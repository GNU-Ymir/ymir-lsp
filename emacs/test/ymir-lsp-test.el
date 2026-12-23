;;; ymir-lsp-test.el --- Tests of ymir-lsp.el -*- lexical-binding: t; -*-

;; emacs -Q --batch -L emacs -L <directory of yr-mode> -l emacs/test/ymir-lsp-test.el -f ert-run-tests-batch-and-exit

(require 'ert)
(require 'eglot)
(require 'yr-mode)
(require 'ymir-lsp)

(ymir-lsp-setup)
(setq yr-mode-hook nil) ; a test starts the server itself

(defconst ymir-lsp-test--manifest
  "name = \"pkg\"\nversion = \"0.1.0\"\ntype = \"executable\"\nlicense = \"GPL-v3\"\nauthors = [\"me\"]\ndescription = \"pkg\"\n")

(defmacro ymir-lsp-test--in-package (file content &rest body)
  "Run BODY in the buffer of FILE, holding CONTENT, in a new package."
  (declare (indent 2))
  `(let* ((dir (file-name-as-directory (file-truename (make-temp-file "ymir-lsp-emacs" t))))
          (path (expand-file-name ,file dir)))
     (unwind-protect
         (progn
           (write-region ymir-lsp-test--manifest nil (expand-file-name "gyllir.toml" dir) nil 'quiet)
           (make-directory (file-name-directory path) t)
           (write-region ,content nil path nil 'quiet)
           (with-current-buffer (find-file-noselect path)
             (unwind-protect (progn ,@body)
               (set-buffer-modified-p nil)
               (kill-buffer))))
       (delete-directory dir t))))

(defun ymir-lsp-test--wait (predicate)
  "Wait until PREDICATE returns non-nil, and return it."
  (with-timeout (30 (ert-fail "Timed out"))
    (let (res)
      (while (not (setq res (funcall predicate))) (accept-process-output nil 0.05))
      res)))

(ert-deftest ymir-lsp-the-server-runs-under-its-budget ()
  (cl-letf (((symbol-function 'executable-find) (lambda (name &rest _) (concat "/bin/" name))))
    (let ((ymir-lsp-memory-budget 0))
      (should (equal (ymir-lsp--command-line) '("/bin/ymir-lsp"))))
    (let ((ymir-lsp-memory-budget 1024))
      (cl-letf (((symbol-function 'ymir-lsp--systemd-p) #'ignore))
        (should (equal (ymir-lsp--command-line) '("env" "NIDHOGG_MEMLIMIT=512M" "NIDHOGG_GOGC=50" "/bin/ymir-lsp"))))
      (cl-letf (((symbol-function 'ymir-lsp--systemd-p) #'always))
        (should (member "MemoryMax=1024M" (ymir-lsp--command-line)))
        (should (equal (last (ymir-lsp--command-line) 4) '("env" "NIDHOGG_MEMLIMIT=512M" "NIDHOGG_GOGC=50" "/bin/ymir-lsp")))))))

(ert-deftest ymir-lsp-a-test-is-filtered-by-its-module ()
  (ymir-lsp-test--in-package "test/a/b.yr" "in b;\n\n__test first {\n}\n\n__test {\n}\n"
    (should-not (progn (goto-char (point-min)) (ymir-lsp--test-filter)))
    (search-forward "first {\n")
    (should (equal (ymir-lsp--test-filter) "a::b::first"))
    (goto-char (point-max))
    (should-not (ymir-lsp--test-filter))))

(ert-deftest ymir-lsp-a-dependency-is-in-the-project-of-its-package ()
  (let ((project-find-functions (list #'ymir-lsp--project #'project-try-vc)))
    (ymir-lsp-test--in-package ".deps/dep/src/dep.yr" "in dep;\n"
      (should (equal (file-truename (project-root (project-current))) dir)))))

(ert-deftest ymir-lsp-the-locations-of-gyllir-are-linked ()
  (skip-unless (executable-find ymir-lsp-gyllir-command))
  (ymir-lsp-test--in-package "src/main.yr" "in main;\n\nfn main () {\n    foo (1);\n}\n"
    (let* ((output (ymir-lsp-build))
           (process (get-buffer-process output)))
      (ymir-lsp-test--wait (lambda () (not (process-live-p process))))
      (accept-process-output nil 0.1)
      (with-current-buffer output
        (should (derived-mode-p 'ymir-lsp-gyllir-mode))
        (goto-char (point-min))
        (should-not (search-forward "\e[" nil t))
        (next-error 1 t))
      (with-current-buffer (find-buffer-visiting path)
        (should (looking-at-p "foo (1)")))
      (kill-buffer output))))

;; Meta+Alt+L, whose Meta is the super of Emacs, and Alt+Shift+T, as in the IntelliJ plugin
(ert-deftest ymir-lsp-the-keys-are-bound ()
  (should (eq (lookup-key yr-mode-map (kbd "M-s-l")) #'ymir-lsp-format-buffer))
  (should (eq (lookup-key yr-mode-map (kbd "M-T")) #'ymir-lsp-toggle-test-file)))

(ert-deftest ymir-lsp-the-test-file-of-a-module-is-opened-and-back ()
  (dolist (files '(("src/main.yr" . "test/__test__.yr") ("src/a/b.yr" . "test/a/b.yr")
                   ("src/a/b.yr" . "test/b.yr") ("src/a/b/c.yr" . "test/a_test/b/c.yr")))
    (ymir-lsp-test--in-package (car files) ""
      (let ((test (expand-file-name (cdr files) dir)))
        (should-not (ymir-lsp--counterpart))
        (make-directory (file-name-directory test) t)
        (write-region "" nil test nil 'quiet)
        (save-window-excursion
          (ymir-lsp-toggle-test-file)
          (should (equal buffer-file-name test))
          (ymir-lsp-toggle-test-file)
          (should (equal buffer-file-name path))
          (kill-buffer (find-buffer-visiting test)))))))

(ert-deftest ymir-lsp-the-directories-are-the-ones-of-the-manifest ()
  (let ((ymir-lsp-test--manifest
         (concat ymir-lsp-test--manifest
                 "source-dir = \"lib\"\ntest-dir = \"check\"\n\n"
                 "[targets.cli]\nsource-dir = \"cli/src\" # the command line\ntest-dir = \"cli/test\"\ntest-root = \"all\"\n\n"
                 "[targets.cli.version]\nsource-dir = \"no\"\n\n[targets.core]\ntype = \"library\"\n")))
    (dolist (files '(("cli/src/main.yr" "cli/test/all.yr" "main") ("cli/src/a/b.yr" "cli/test/b.yr" "a::b")
                     ("lib/a/b.yr" "check/a_test/b.yr" "a::b") ("lib/__lib__.yr" "check/__test__.yr" "__lib__")))
      (ymir-lsp-test--in-package (car files) ""
        (let ((test (expand-file-name (nth 1 files) dir)))
          (should (equal (ymir-lsp--module) (nth 2 files)))
          (make-directory (file-name-directory test) t)
          (write-region "" nil test nil 'quiet)
          (save-window-excursion
            (ymir-lsp-toggle-test-file)
            (should (equal buffer-file-name test))
            (ymir-lsp-toggle-test-file)
            (should (equal buffer-file-name path))
            (kill-buffer (find-buffer-visiting test))))))
    (ymir-lsp-test--in-package "src/a.yr" ""
      (should-error (ymir-lsp-toggle-test-file) :type 'user-error))
    (ymir-lsp-test--in-package "cli/src/a/b.yr" ""
      (cl-letf (((symbol-function 'yes-or-no-p) #'always))
        (save-window-excursion
          (ymir-lsp-toggle-test-file)
          (should (equal buffer-file-name (expand-file-name "cli/test/a_test/b.yr" dir)))
          (set-buffer-modified-p nil)
          (kill-buffer))))))

(ert-deftest ymir-lsp-the-stack-traces-are-linked ()
  (should (string-match (car ymir-lsp-trace-regexp) "  | │     ╘═> /tmp/x/test/unit.yr:113"))
  (should (string-match (car ymir-lsp-location-regexp) " --> test/unit.yr:(191,20)")))

(ert-deftest ymir-lsp-a-buffer-is-served ()
  (skip-unless (executable-find ymir-lsp-command))
  (let ((eglot-sync-connect 30)
        (eglot-autoshutdown t))
    (ymir-lsp-test--in-package "src/main.yr" "in main;\n\nfn one ()-> i32 { 1 }\n\nfn main () {\n    let a = one ();\n    foo (a);\n}\n"
      (yr-mode)
      (apply #'eglot--connect (eglot--guess-contact))
      (should (ymir-lsp-test--wait #'eglot-managed-p))
      (should (equal (plist-get (eglot--TextDocumentItem) :languageId) "ymir"))

      (should (ymir-lsp-test--wait
               (lambda () (seq-find (lambda (d) (string-match-p "undefined symbol foo" (flymake-diagnostic-text d)))
                                    (progn (flymake-start) (flymake-diagnostics))))))

      (search-forward "= on")
      (let ((defs (xref-backend-definitions 'eglot (xref-backend-identifier-at-point 'eglot))))
        (should (equal (xref-location-line (xref-item-location (car defs))) 3)))

      (call-interactively (key-binding [remap yr-format-buffer]))
      (should (string-match-p "^fn one()-> i32 { 1 }$" (buffer-string)))
      (eglot-shutdown (eglot-current-server)))))

;;; ymir-lsp-test.el ends here
