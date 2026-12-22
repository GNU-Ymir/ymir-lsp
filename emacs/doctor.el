;; -*- lexical-binding: t; no-byte-compile: t; -*-
;;; lang/ymir/doctor.el

(assert! (or (not (modulep! :tools lsp))
             (modulep! :tools lsp +eglot))
         "This module uses eglot, enable (:tools (lsp +eglot)) rather than lsp")

(unless (executable-find "ymir-lsp")
  (warn! "Couldn't find ymir-lsp in the PATH, set `ymir-lsp-command'"))

(unless (executable-find "gyllir")
  (warn! "Couldn't find gyllir in the PATH, building and testing will fail"))
