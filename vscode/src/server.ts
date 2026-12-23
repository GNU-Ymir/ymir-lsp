import { type ChildProcess, spawn } from 'node:child_process';
import { homedir } from 'node:os';
import * as vscode from 'vscode';
import {
  CloseAction, type CloseHandlerResult, type ErrorHandler, LanguageClient, type LanguageClientOptions,
} from 'vscode-languageclient/node';
import { type Exit, findExecutable, GC_OUT_OF_MEMORY, MemoryBudget } from './budget';

/** The time a server is given to end, in milliseconds. */
const EXIT_TIMEOUT = 2000;

/** The number of times a crashing server is started again within 3 minutes. */
const MAX_RESTARTS = 4;

/**
 * A run of `ymir-lsp` on stdio, under the settings of its creation, and its client. A server that
 * crashes is started again, but for one killed on its memory budget, which `onBudget` is called with.
 */
export class YmirServer {
  private readonly client: LanguageClient;
  private readonly restarts: ErrorHandler;
  private process: ChildProcess | undefined;
  private exit: Promise<Exit> | undefined;
  private stopping = false;

  constructor(
    private readonly path: string,
    private readonly budget: MemoryBudget,
    compiledDocuments: number,
    output: vscode.LogOutputChannel,
    private readonly onBudget: (budget: MemoryBudget) => void,
  ) {
    const options: LanguageClientOptions = {
      documentSelector: [{ scheme: 'file', language: 'ymir' }],
      initializationOptions: { compiledDocuments },
      outputChannel: output,
      errorHandler: {
        error: (error, message, count) => this.restarts.error(error, message, count),
        closed: () => this.closed(),
      },
    };
    this.client = new LanguageClient('ymir', 'Ymir Language Server', () => this.spawn(), options);
    this.restarts = this.client.createDefaultErrorHandler(MAX_RESTARTS);
  }

  /** Starts the server, once it answered the initialization. */
  start(): Promise<void> {
    return this.client.start();
  }

  /** Stops the server, killing it if it does not end by itself. */
  async stop(): Promise<void> {
    this.stopping = true;
    try {
      await this.client.dispose(EXIT_TIMEOUT);
    } catch {
      // The server is still starting, or does not answer
    }
    if (await this.ended() === undefined) this.process?.kill('SIGKILL');
  }

  private async spawn(): Promise<ChildProcess> {
    if (this.stopping) throw new Error('The server is stopped');
    const server = findExecutable(this.path);
    if (server === undefined) throw new Error(`No executable '${this.path}'`);
    const { command, args, env } = this.budget.commandLine(server);
    const cwd = vscode.workspace.workspaceFolders?.find(folder => folder.uri.scheme === 'file')?.uri.fsPath;
    const child = spawn(command, args, { cwd: cwd ?? homedir(), env: { ...process.env, ...env } });
    let gcOutOfMemory = false;
    child.stderr.on('data', (data: Buffer) => {
      if (data.includes(GC_OUT_OF_MEMORY)) gcOutOfMemory = true;
    });
    this.process = child;
    this.exit = new Promise(resolve => {
      child.once('error', () => resolve({ code: null, signal: null, gcOutOfMemory }));
      child.once('close', (code, signal) => resolve({ code, signal, gcOutOfMemory }));
    });
    return child;
  }

  /** How the server ended, `undefined` if it is still running after `EXIT_TIMEOUT`. */
  private async ended(): Promise<Exit | undefined> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<undefined>(resolve => {
      timer = setTimeout(() => resolve(undefined), EXIT_TIMEOUT);
    });
    const exit = await Promise.race([this.exit, timeout]);
    clearTimeout(timer);
    return exit;
  }

  private async closed(): Promise<CloseHandlerResult> {
    if (this.stopping) return { action: CloseAction.DoNotRestart, handled: true };
    const exit = await this.ended();
    if (exit !== undefined && this.budget.exceeded(exit)) {
      this.onBudget(this.budget);
      return { action: CloseAction.DoNotRestart, handled: true };
    }
    return this.stopping ? { action: CloseAction.DoNotRestart, handled: true } : this.restarts.closed();
  }
}
