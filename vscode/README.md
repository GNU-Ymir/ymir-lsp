# Ymir for VS Code

Serves the `.yr` files through `ymir-lsp`, which has to be installed: diagnostics, hover, definition,
references, highlights, rename, semantic tokens, outline, workspace symbols, completion, quick fixes
and formatting. The packages of gyllir are built, run, tested and debugged, with gdb 14 or later: from
the links above `fn main`, the gutter of the `__test`, the *Testing* view, the `gyllir` tasks, or a
`launch.json` of the type `ymir`.

Meta+Alt+L formats the file or the selection, and Alt+Shift+T goes from a module to its test module and
back.

| Setting | Default | |
| --- | --- | --- |
| `ymir.server.path` | `ymir-lsp` | The path of `ymir-lsp`, or its name to look it up in the PATH |
| `ymir.server.memoryBudget` | `2048` | The memory the server may use before it is stopped, in MiB, `0` for no limit |
| `ymir.server.compiledDocuments` | `5` | The number of open documents the server compiles, `0` for all |
| `ymir.gyllir.path` | `gyllir` | The path of `gyllir`, or its name |
| `ymir.gdb.path` | `gdb` | The path of `gdb`, or its name |

The ones of the server are taken into account by *Ymir: Restart Language Server*. The server and gyllir
run the compiler a package names: they are only started in a trusted workspace.
