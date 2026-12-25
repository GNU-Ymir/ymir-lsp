# ymir-lsp

The language server of Ymir, built on the `ymirc` frontend (`libymirc`) and the `ymirfmt` formatter
(`libymirfmt`): diagnostics, hover, definition, references, highlights, semantic tokens, outline,
workspace symbols, completion, quick fixes and formatting over the Language Server Protocol, on
stdio or TCP. The repository also holds the IntelliJ plugin using it, in `intellij/`, the Emacs one,
in `emacs/`, and the VS Code extension, in `vscode/`.

## Installation

A [release](https://github.com/GNU-Ymir/ymir-lsp/releases) holds the server and its plugins, all of
its version:

```sh
sudo apt install ./ymir-lsp_<version>_amd64.deb     # the server, on Ubuntu 26.04
code --install-extension ymir-<version>.vsix        # VS Code
```

`ymir-intellij-<version>.zip` is installed in IntelliJ by *Settings > Plugins > Install Plugin from
Disk…*, and `ymir-lsp-<version>.tar` in Emacs by `M-x package-install-file`, `(ymir-lsp-setup)` being
added to the init file. The server compiles the documents with the std of
[brokkr](https://github.com/GNU-Ymir/bootstrap/releases), installed apart, as
[gyllir](https://github.com/GNU-Ymir/Gyllir/releases) is.

The *Release* workflow, started by hand, tests, packages and publishes them. `docker build --output
dist .` writes the same files in `dist/`.

## The server

```sh
gyllir build      # ./ymir-lsp
gyllir test
```

`ymirc` and `ymirfmt` are libraries of [bootstrap](https://github.com/GNU-Ymir/bootstrap), pinned to
a release by `gyllir.lock` (`gyllir update ymirc` moves it). They are built by the `brokkr` the
`[compiler]` of this package pins, the toolchain `YMIR_VERSION` records. A `gyllir.toml.override`,
which git ignores, builds them from a local checkout of bootstrap:

```toml
[dependencies.ymirc]
version = "*"
url = { local = "/absolute/path/to/bootstrap" }
```

```sh
ymir-lsp                  # on stdio, how an editor starts it
ymir-lsp --listen=PORT    # waits for the client to connect on PORT
ymir-lsp --socket=PORT    # connects to the client listening on PORT
```

`--host=HOST` sets the address of the last two, `127.0.0.1` by default. A file is checked as gyllir
builds it: in the package of the closest `gyllir.toml`, a file of the source directory of a target
is a module of its root file (`main.yr`, `__lib__.yr`, or `package-root`), and a file of its test
directory a module of its `test-root`, `__test__.yr` by default, a package declaring no
`[targets.<name>]` being a single target of its top-level fields. It is compiled against the library
targets of the packages of `.deps/` the target selects with `link-targets`, and the targets of its
package it links, those of a path target included (`[targets.<name>] path = "dir"`), with the `-I`,
`-iprefix`, `-nostdinc`, `-fversion` and `--target` of the `flags` of the target, its `version`
table, the `PACKAGE_VERSION` of its package, and the `__test` blocks. The `gyllir.toml.override` of
a package is laid over its `gyllir.toml`. Any other file is checked alone. The compiler of a package
is the `bin` of its `[compiler]`, the one gyllir installed in its `.deps` otherwise, or the one of
the package it is a dependency or a path target of, and `brokkr` by default, which a file checked
alone is compiled by, `gyc` being the one of the versions before 1.18. Its std is the
`include/ymir/<version>` of its prefix, under the version of its `--version`. The open documents of
a target are checked together, by one compilation of their modules as `-fmodule` selects them: each
is given the diagnostics of its file, and the ones of the other files at its start. Only the 5 most
recently opened, saved or queried documents are compiled, the `compiledDocuments` of the
`initializationOptions`, `0` for all of them: the others keep the diagnostics of their latest check,
and a query about one compiles it again. A closed document leaves the compilation of its target. A
document is checked when it is opened and when it is saved, as `gyllir build` would check its file,
its warnings being reported as such: the text of an open document as it was last saved stands in for
its file, and the edits not saved yet are compiled by none, the queries answering from the latest
check until the next save. A save checks again the open documents reading a document changed since
their latest check.

A hover shows the signature of the entity under the cursor, followed by the documentation comment
of a symbol, in Markdown when the client renders it: its paragraphs, its tags (`@params:`,
`@returns:`, `@example:`...) as labelled sections, their `- name: text` items as lists, and its
code blocks and HTML as they are written.

The references of a symbol are its usages in the compilation of the document, and in the ones of the
packages of the workspace folders, sources and tests, the ones that can see its declaration compiled
one after the other for the request, none being kept: the modules the document does not read are
searched as well. The highlights of a symbol are its usages in the document. A rename writes the new
name in place of the references of the entity, its declaration included, whose token is its name: an
entity declared in the workspace folders, out of their `.deps`, or in the directory of the document
without any, and not a module, is renamed to an identifier that is not a keyword.

The semantic tokens of a document are its tokens naming an entity in its compilation, a token once:
typed by the kind of the entity (`namespace`, `class`, `struct`, `enum`, `interface`, `type`,
`function`, `method`, `macro`, `variable`, `parameter`, `property` for a field, `enumMember` for a
field of an enum, or `decorator` for a tag), a mock being typed as what it mocks and a named `use`
as what it binds, a declaration carrying the `declaration` modifier and an async function the
`async` one. A name resolving to nothing has none. The outline of a document lists its declarations,
its tags as interfaces, an `impl Trait for Type` with its methods, and its mocks as what they mock,
the declarations of a `@companion` module under its type.

The completion at a position lists the names starting with the identifier it ends, as of the latest
check of the document: the members of the value before a `.`, `run` and `poll` for an async value,
the symbols of the module before a `::`, the slots `calls` and `returns` of a mock and the methods
of the type it mocks, the pragmas after `__pragma!`, the versions active for the target in the
condition of a `#if` or of `__pragma!has_version`, the tags in a tag list `#[...]` and the
parameters of the tag in its arguments, and otherwise the locals in scope, the visible symbols and,
once a prefix is written, the keywords.

A diagnostic carries its quick fixes: the edits ymirc proposes, preceded by the ones of the server.
An undefined symbol is fixed by the `use` of each module declaring it publicly, or binding it by a
`pub use`, among the modules of the workspace symbols and the public ones of the std and of the
dependencies, used or not, and the name of a module by the `use` of it, a `use` resolving no symbol
by its removal, a local variable written to while immutable by its `mut`, or its `dmut` when a part
of it is written to, a variable declared `mut` but never mutated by the removal of its decorator, a
`mod` declared without a root by its `mod ::x;` and its `mod .x;`, the one whose file exists first,
and a `__version!X` by its `__pragma!has_version(X)`. The `use` declarations are rewritten in their
canonical form, as the formatting writes them.

The workspace symbols are the top-level declarations of the modules compiled, a named `use` being
one of the kind of what it binds, and of the modules of the std and of `.deps` they use, as of their
latest compilation: the packages of the workspace folders are compiled whole, sources and tests,
once the server is idle after the initialization, and after a save for the ones a document they read
changed in since, giving way to any message of the client, and a checked document replaces the
declarations of its file. A query matches the names starting with its first character and holding
the others in order.

A document is formatted in its canonical form, the one of `ymirfmt`, the formatter released with
brokkr, whose library (`ymirfmt`, of the bootstrap `gyllir.lock` pins) the server is linked with: the
`ymirfmt` of the same release, and the `gyllir fmt` of a package pinning it, write the same text, on
lines of 120 characters. No `ymirfmt` has to be installed. The consecutive top-level `use`
declarations importing a path are merged and sorted, `std` last, a named `use` being kept where it
is. A range formats the declarations it is in, and a document that does not parse is left as it is.

## The IntelliJ plugin

```sh
cd intellij
./gradlew buildPlugin   # build/distributions/ymir-intellij-<version>.zip, to install from disk
./gradlew runIde        # an IDE with the plugin installed, in a sandbox
```

It runs in IntelliJ-based IDEs from 2026.1, and depends on
[LSP4IJ](https://plugins.jetbrains.com/plugin/23257-lsp4ij), which starts `ymir-lsp` for the `.yr`
files and maps its features onto the IDE, and on the bundled TextMate plugin, which highlights them
with the grammar of `intellij/textmate/ymir`, the tag lists `#[...]` as attributes paired as
brackets and the conditions of `#if` as versions, `self` and `super` in a color of their own, set
under *Settings > Editor > Color Scheme > Ymir*. The command starting the server is `ymir-lsp` from
the PATH by default, and set under *Settings > Languages & Frameworks > Ymir*. It runs under a
memory budget set there, 2048 MiB by default and `0` for none: in a systemd user scope killing it
past the budget without letting it swap (`systemd-run --user --scope -p MemoryMax=<budget>M -p
MemorySwapMax=0`), the GC aiming at half of it (`NIDHOGG_MEMLIMIT`) and collecting once its heap
grew by half (`NIDHOGG_GOGC=50`). A server stopped on its budget is not restarted, and a
notification offers to raise the budget or to restart it. The number of open documents the server
compiles, 5 by default, is set there as well. In IntelliJ IDEA, *File > New > Project… > Ymir*
creates a gyllir package, an executable or a library, as `gyllir init` lays it out.

A *Gyllir* run configuration runs `gyllir run`, `build` or `test` in a package, the locations of
the diagnostics of brokkr linked to their file. A project rooted at a package gets its configurations
when first opened (*Run* and *Test*, or *Test* and *Build* for a library), and the gutter of
`fn main` runs or debugs the package. A `test` configuration takes the `--filter` of the tests it
runs, `module::test` glob segments, and an environment file of `KEY=VALUE` lines set in the
environment of the tests (`--env-file`). The gutter of a `__test` runs or debugs this test alone,
in a configuration filtering it by its module, the path of its file under the source or test
directory, and its name, its rank among the tests of the module when unnamed, `name[*]` for the
cases of a parameterized one: it takes the arguments and the environment file of the
configuration running the tests of the package.

Debugging a *Run* or *Test* configuration builds the program, or its tests with `gyllir test
--dry`, and runs it under gdb, 14 or later, through its Debug Adapter Protocol and the client of
LSP4IJ: the breakpoints of the gutter of the `.yr` files stop it, and *Frames* and *Variables*
show its stack and the values of each frame. The arguments of a package of several targets name
the one to debug first, and the tests run on the filter of the configuration, in the variables of
its environment file. gdb is `gdb` from the PATH by default, set under *Settings > Languages &
Frameworks > Ymir*, and loads `intellij/gdb/ymir.py`, naming the frames by their demangled Ymir
function, eliding the frames of the runtime, leaving the temporaries of the compiler out of the
locals, passing over the signal its GC stops the threads with, and printing the slices, options, maps and objects of Ymir.

The documentation popup of a symbol, on hover or Ctrl+Q, is the hover of the server, rendered by
LSP4IJ, its code blocks highlighted with the grammar.

Alt+Enter on a diagnostic lists its quick fixes, along with the generic actions of the IDE.

*Find Usages* (Alt+F7), *Show Usages* (Ctrl+Alt+F7), and Ctrl+click on a declaration list the
usages of a symbol in the packages of the workspace, and the ones of the file are highlighted
under the caret.
LSP4IJ cuts a `.yr` file into the semantic tokens of the server, Ctrl+click going to the declaration
of a reference and showing the usages of a declaration, while a name without a token, one the server
resolves to nothing, is neither highlighted nor navigated from.

*Go to Class* lists the structs, classes, enums, traits and type `def`s of the workspace symbols
of the server, and *Go to Symbol* all of them, with the module declaring them. Those of the std
and of `.deps`, which is excluded from a project rooted at a package, are listed with the
non-project items.

*Navigate > Ymir Test Module* (Alt+Shift+T) opens the test module of a module of a gyllir package,
and the module a test module tests, as *Navigate > Test* does: `src/a/b.yr` is tested by the first
of `test/a/b.yr`, `test/b.yr` and `test/a_test/b.yr`, `a` being the directory of the package root,
and the root module of the sources by the one of the tests, in the directories and roots of the
`gyllir.toml` of the package.

Enter, and a closing bracket typed at the start of a line, indent the line as the formatting does,
without the server: a block, and a list opened at the end of its line, once more than the line
opening it, a list aligned on its first element, the value of its named element `name-> value` on
this value, and once more the body of an `if`, a loop or an `else` without braces, the value of a
`=` or a `=>` ending a line, and a line starting with an operator. Enter between two brackets puts
the closing one on a line of its own, and an opening bracket typed is closed once, at the end of
the file as elsewhere.

*Code > Reformat Ymir Code* (Meta+Alt+L, Ctrl+Alt+L being the screen lock of most Linux
desktops) runs *Reformat Code* in a `.yr` file, or on the lines of the selection, formatted by the
plugin rather than by the server: each line indented as on Enter, a line continuing the expression
of the line before it moved along with it, the tokens of a line spaced as the server spaces them,
the spaces aligning a `=`, a `=>`, a `{` or a comment kept, the trailing spaces removed and the
empty lines following each other merged. Only the whitespace changes: no line is broken or joined,
and the `use` declarations are left in their order. *Code > Reformat Ymir Code with ymir-lsp*
rewrites the file, or the declarations of the selection, in the canonical form of the server.

*Code > Optimize Imports* (Ctrl+Alt+O) rewrites the top-level `use` declarations of a `.yr` file in
their canonical form, as the formatting of the server does, without the server, and removes the
ones the latest diagnostics of the session report unused (E3038). A run of declarations holding a
comment, or one that is not a plain path, is left as it is.

*Code > Generate* (Alt+Insert, Cmd+N on macOS) in a class or a record of a `.yr` file writes, without
the server, a *Ymir Constructor* initializing the fields chosen among the ones its `let` declare,
after the last of them, or a *Ymir Method*, private and returning nothing, of the name given, taking
`mut self` when asked and `self` otherwise, on the empty line of the caret or at the end of the body.

The build downloads the IDE of `platformVersion` (`gradle.properties`). To build against an
installed one instead, set `platformLocalPath` to its directory, e.g. in
`~/.gradle/gradle.properties`. Gradle needs a JDK 21 to compile the plugin, and fetches one when
none is installed.

## The Emacs package

`emacs/` holds `yr-mode`, the major mode of the `.yr` files, and `ymir-lsp`, which serves its buffers
through eglot, in Emacs 29 or later. It is a module of Doom Emacs as well, which the `uv run install-emacs` of ymir-dev installs,
or by hand:

```sh
mkdir -p ~/.config/doom/modules/lang
ln -s "$PWD/emacs" ~/.config/doom/modules/lang/ymir
```

then `ymir` is added under `:lang` in `init.el`, and `doom sync` run. With `(lsp +eglot)` under
`:tools`, Doom configures the eglot it installs; the one of Emacs is used otherwise. In another
Emacs, `emacs/` is added to the `load-path`:

```elisp
(require 'yr-mode)
(require 'ymir-lsp)
(ymir-lsp-setup)
```

The settings are `ymir-lsp-command`, `ymir-lsp-memory-budget` and `ymir-lsp-compiled-documents`, as
in the IntelliJ plugin, and `ymir-lsp-format-on-save`, off by default. `ymir-lsp-build`,
`ymir-lsp-run`, `ymir-lsp-test`, `ymir-lsp-test-file` and `ymir-lsp-test-at-point` run gyllir in the
package of the file, the locations of its diagnostics and of the stack traces linked. As in the
IntelliJ plugin, Meta+Alt+L (`M-s-l`, Meta being the super of Emacs) formats the buffer, and
Alt+Shift+T (`M-T`) opens the test file of a module, or the module a test file tests, in the
directories of the `gyllir.toml` of the package, found as *Navigate > Ymir Test Module* does, a
module without any being offered a new one. Doom binds the commands under its localleader, `C-c l` or
`SPC m`: `b`, `r`, `t a`, `t f` and `t t`, with `f` to format, `T` for the test file, `a` for the
quick fixes and `R` to rename.

```sh
emacs -Q --batch -L emacs -l emacs/test/ymir-lsp-test.el -f ert-run-tests-batch-and-exit
```

## The VS Code extension

```sh
cd vscode
npm ci
npm run package                             # ymir-<version>.vsix
code --install-extension ymir-*.vsix
```

It runs in VS Code from 1.91, and starts `ymir-lsp` on stdio for the `.yr` files, or for a workspace
rooted at a package, highlighted before the server answers with the grammar of
`intellij/textmate/ymir`, which the build copies. The settings are `ymir.server.path`,
`ymir.server.memoryBudget` and `ymir.server.compiledDocuments`, as in the IntelliJ plugin, taken into
account by *Ymir: Restart Language Server*. A server stopped on its budget is not restarted, and a
notification offers to open the setting or to restart it, while one that crashes is started again, up
to 4 times in 3 minutes. The server and gyllir running the compiler a package names, they are only
started in a trusted workspace, the files of the others being highlighted alone.

The *Run* and *Debug* links above `fn main`, and the buttons of the editor, run or debug the target it
is the root of, asked for when several may be, and the tests in a file of the tests or of a library.
The gutter of a `__test` runs or debugs this test alone, and the *Testing* view the ones of a module or
of a package, a failure being shown at the innermost frame of its stack in the package. The tests are
named as in the IntelliJ plugin, and the ones of a module no package root reaches are reported as not
run. The `gyllir` tasks build, run and test the packages of the workspace: the locations of their
diagnostics are linked in the terminal, and listed in the *Problems* of a workspace folder that is the
package itself.

Meta+Alt+L formats the file, or the declarations of the selection, as the server does, and Alt+Shift+T
opens the test module of a module, or the module a test module tests, found as *Navigate > Ymir Test
Module* does in the IntelliJ plugin: a module without any is offered a new one, `test/a_test/b.yr` for
`src/a/b.yr`, declared by the modules above it up to the root of the tests.

A session builds the program, or its tests with `gyllir test --dry`, and runs it under gdb, 14 or
later, through its Debug Adapter Protocol, with `intellij/gdb/ymir.py`, which the build copies as well.
It is set in a `launch.json` by the type `ymir`, with the `command`, `run` or `test`, the `package`,
the `target`, the `filter` of the tests, the `args` and the `env` of the program. `ymir.gyllir.path` and
`ymir.gdb.path` set the commands of gyllir and gdb.

```sh
npm test                                    # with ymir-lsp, gyllir, brokkr and gdb in the PATH
```

The tests run in a VS Code they download, or in the one whose executable `VSCODE` names, and open no
window when `HEADLESS=1` is set. `SUITES`, `extension` or `gyllir`, runs one of their suites.
