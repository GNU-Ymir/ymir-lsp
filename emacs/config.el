;;; lang/ymir/config.el -*- lexical-binding: t; -*-

(add-load-path! ".")

(use-package! yr-mode
  :mode "\\.yr\\'")

(after! yr-mode
  (require 'ymir-lsp)
  (ymir-lsp-setup))

(set-popup-rule! "^\\*ymir-lsp-gyllir\\*" :size 0.3 :quit t :select nil :ttl nil)

(after! yr-mode
  (map! :map yr-mode-map
        :localleader
        :desc "Code action"      "a" #'eglot-code-actions
        :desc "Build"            "b" #'ymir-lsp-build
        :desc "Format"           "f" #'ymir-lsp-format-buffer
        :desc "Optimize imports" "o" #'yr-optimize-imports
        :desc "Run"              "r" #'ymir-lsp-run
        :desc "Rename"           "R" #'eglot-rename
        :desc "Restart server"   "q" #'eglot-reconnect
        :desc "Toggle test file" "T" #'ymir-lsp-toggle-test-file
        (:prefix ("t" . "test")
         :desc "All tests"       "a" #'ymir-lsp-test
         :desc "Test file"       "f" #'ymir-lsp-test-file
         :desc "Test at point"   "t" #'ymir-lsp-test-at-point)))
