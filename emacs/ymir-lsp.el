;;; ymir-lsp.el --- The Ymir language server and gyllir in yr-mode -*- lexical-binding: t; -*-

;; Version: 0.1.0
;; Package-Requires: ((emacs "29.1"))
;; Keywords: languages, tools

;;; Commentary:

;; Starts `ymir-lsp' for the buffers of `yr-mode' through eglot, and runs the
;; gyllir package of a file, its tests or the test at point in a compilation
;; buffer.  `ymir-lsp-setup' enables all of it:
;;
;;   (require 'ymir-lsp)
;;   (ymir-lsp-setup)

;;; Code:

(require 'ansi-color)
(require 'compile)
(require 'project)
(require 'seq)
(require 'subr-x)

(defvar eglot-server-programs)
(defvar eglot-extend-to-xref)
(defvar yr-mode-map)
(declare-function eglot-ensure "eglot")
(declare-function eglot-format-buffer "eglot")
(declare-function eglot-managed-p "eglot")
(declare-function eglot-server-capable "eglot")
(declare-function yr--test-toggle-create-test "yr-mode")
(declare-function yr--test-toggle-module-name "yr-mode")
(declare-function yr--test-toggle-testify-first "yr-mode")

(defgroup ymir-lsp nil
  "The Ymir language server."
  :group 'languages
  :prefix "ymir-lsp-")

(defcustom ymir-lsp-command "ymir-lsp"
  "The language server, a path or a name looked up in the PATH."
  :type 'string)

(defcustom ymir-lsp-gyllir-command "gyllir"
  "The build tool, a path or a name looked up in the PATH."
  :type 'string)

(defcustom ymir-lsp-memory-budget 2048
  "The memory the server may use in MiB, 0 for no limit.
Its collector aims at half of it, and the server is killed past
it when a systemd user session runs."
  :type 'natnum)

(defcustom ymir-lsp-compiled-documents 5
  "The number of open documents the server compiles, 0 for all of them."
  :type 'natnum)

(defcustom ymir-lsp-format-on-save nil
  "Whether a buffer is formatted by the server before it is saved."
  :type 'boolean
  :safe #'booleanp)

;;; The server

(defun ymir-lsp--systemd-p ()
  "Return non-nil if a systemd user session can run the server in a scope."
  (and (executable-find "systemd-run")
       (when-let* ((runtime (getenv "XDG_RUNTIME_DIR")))
         (file-exists-p (expand-file-name "systemd/private" runtime)))))

(defun ymir-lsp--command-line ()
  "Return the command running the server under its memory budget."
  (let ((server (expand-file-name (or (executable-find ymir-lsp-command)
                                      (user-error "No `%s' in the PATH, see `ymir-lsp-command'" ymir-lsp-command)))))
    (if (zerop ymir-lsp-memory-budget)
        (list server)
      (append (when (ymir-lsp--systemd-p)
                (list "systemd-run" "--user" "--scope" "--quiet"
                      "-p" (format "MemoryMax=%dM" ymir-lsp-memory-budget) "-p" "MemorySwapMax=0"))
              ;; The collector works harder near its limit, which leaves room for what is not in its heap
              (list "env" (format "NIDHOGG_MEMLIMIT=%dM" (/ ymir-lsp-memory-budget 2))
                    "NIDHOGG_GOGC=50" server)))))

(defun ymir-lsp-contact (&optional _interactive _project)
  "Return the way eglot starts the server."
  (append (ymir-lsp--command-line)
          (list :initializationOptions (list :compiledDocuments ymir-lsp-compiled-documents))))

(defun ymir-lsp--project (dir)
  "Return the project of DIR, when it needs another one than the default.
A dependency in the `.deps' of a package is in the project of this package, and
a package out of version control is a project of its own."
  (let ((dir (expand-file-name dir)))
    (if (string-match "/\\.deps/" dir)
        (project-current nil (substring dir 0 (1+ (match-beginning 0))))
      (when-let* ((root (ymir-lsp--package-root dir))
                  ((not (project-try-vc dir))))
        (cons 'ymir-lsp (file-name-as-directory root))))))

(cl-defmethod project-root ((project (head ymir-lsp)))
  "Return the directory of the gyllir package PROJECT."
  (cdr project))

(defun ymir-lsp--format-before-save ()
  "Format the buffer when `ymir-lsp-format-on-save' asks for it."
  (when (and ymir-lsp-format-on-save (eglot-managed-p))
    (eglot-format-buffer)))

(defun ymir-lsp-format-buffer ()
  "Format the buffer with the server."
  (interactive)
  (unless (and (featurep 'eglot) (eglot-managed-p))
    (user-error "The language server does not manage this buffer"))
  (eglot-format-buffer))

(defun ymir-lsp-mode-setup ()
  "Start the server for the current buffer, or join the one of its project."
  (when buffer-file-name
    (add-hook 'before-save-hook #'ymir-lsp--format-before-save nil t)
    (if (executable-find ymir-lsp-command)
        (eglot-ensure)
      (message "No `%s' in the PATH, see `ymir-lsp-command'" ymir-lsp-command))))

;;; gyllir

(defun ymir-lsp--package-root (&optional file)
  "Return the directory of the innermost gyllir package of FILE, nil if none."
  (when-let* ((root (locate-dominating-file (or file buffer-file-name default-directory) "gyllir.toml")))
    (expand-file-name root)))

(defun ymir-lsp--colorize ()
  "Apply the colors of the text just inserted in a compilation buffer."
  (let ((inhibit-read-only t))
    (ansi-color-apply-on-region compilation-filter-start (point))))

(defvar ymir-lsp-location-regexp
  '("\\(?:^\\|[ (]\\)\\([^][ \t\n():]+\\.yr\\):(\\([0-9]+\\),\\([0-9]+\\))" 1 2 3)
  "The locations of the diagnostics of brokkr, `src/main.yr:(4,9)'.")

(defvar ymir-lsp-trace-regexp
  '("╘═> \\([^ \t\n:]+\\.yr\\):\\([0-9]+\\)" 1 2 nil 0)
  "The locations of the stack traces of a program, `/a/src/main.yr:4'.")

(define-compilation-mode ymir-lsp-gyllir-mode "Gyllir"
  "The output of gyllir, the locations of its diagnostics linked."
  (setq-local compilation-error-regexp-alist (list ymir-lsp-location-regexp ymir-lsp-trace-regexp))
  (add-hook 'compilation-filter-hook #'ymir-lsp--colorize nil t))

(defun ymir-lsp--gyllir (&rest args)
  "Run gyllir with ARGS in the package of the current buffer."
  (let ((default-directory (or (ymir-lsp--package-root) (user-error "Not in a gyllir package"))))
    (compilation-start (mapconcat #'shell-quote-argument (cons ymir-lsp-gyllir-command args) " ")
                       #'ymir-lsp-gyllir-mode)))

(defun ymir-lsp-build ()
  "Build the package of the current buffer."
  (interactive)
  (ymir-lsp--gyllir "build"))

(defun ymir-lsp-run ()
  "Run the package of the current buffer."
  (interactive)
  (ymir-lsp--gyllir "run"))

(defun ymir-lsp-test ()
  "Run the tests of the package of the current buffer."
  (interactive)
  (ymir-lsp--gyllir "test"))

(defun ymir-lsp--manifest (root)
  "Return the entries of the `gyllir.toml' of ROOT, an alist by table.
The table of the top-level ones is nil, the other ones are the targets."
  (with-temp-buffer
    (insert-file-contents (expand-file-name "gyllir.toml" root))
    (let ((tables (list (list nil))) (table nil) (skipped nil))
      (while (not (eobp))
        (cond
         ((looking-at "[ \t]*\\[[ \t]*targets\\.\"?\\([^]\". \t]+\\)\"?[ \t]*\\]")
          (setq table (match-string 1) skipped nil)
          (unless (assoc table tables) (push (list table) tables)))
         ((looking-at "[ \t]*\\[") (setq skipped t))
         ((and (not skipped) (looking-at "[ \t]*\\([[:alnum:]_-]+\\)[ \t]*=[ \t]*\"\\([^\"\n]*\\)\""))
          (push (cons (match-string 1) (match-string 2)) (cdr (assoc table tables)))))
        (forward-line))
      (nreverse tables))))

(defun ymir-lsp--layouts (root)
  "Return the layouts of the targets of the package ROOT, then its top-level one.
Each is a list of its source and test directories, and of the names of their
root modules, a target taking the top-level entries it does not declare."
  (let* ((tables (ymir-lsp--manifest root))
         (top (cdar tables)))
    (mapcar (lambda (table)
              (let ((entry (lambda (key) (cdr (or (assoc key (cdr table)) (assoc key top))))))
                (list (or (funcall entry "source-dir") "src")
                      (or (funcall entry "test-dir") "test")
                      (or (funcall entry "package-root")
                          (if (equal (funcall entry "type") "library") "__lib__" "main"))
                      (or (funcall entry "test-root") "__test__"))))
            (append (cdr tables) (list (car tables))))))

(defun ymir-lsp--locate ()
  "Return where the current file is in its package, nil if out of its directories.
A plist of the `:root' of the package, the `:layout' of the target, whether the
file is a test, `:test', and its path `:rel' under the innermost directory of a
target holding it."
  (when-let* ((file buffer-file-name)
              (root (ymir-lsp--package-root)))
    (let ((longest 0) res)
      (dolist (layout (ymir-lsp--layouts root) res)
        (dolist (test '(nil t))
          (let ((dir (file-name-as-directory (expand-file-name (if test (nth 1 layout) (car layout)) root))))
            (when (and (> (length dir) longest) (string-prefix-p dir (expand-file-name file)))
              (setq longest (length dir)
                    res (list :root root :layout layout :test test
                              :rel (substring (expand-file-name file) (length dir)))))))))))

(defun ymir-lsp--module ()
  "Return the module of the current file, its path under its source directory."
  (when-let* ((rel (plist-get (ymir-lsp--locate) :rel))
              ((string-suffix-p ".yr" rel)))
    (string-replace "/" "::" (string-remove-suffix ".yr" rel))))

(defun ymir-lsp--test-filter ()
  "Return the filter of the `__test' point is in or after, nil without a named one."
  (save-excursion
    (end-of-line)
    (when-let* (((re-search-backward "^[ \t]*__test\\_>[ \t]*\\([[:alnum:]_]*\\)" nil t))
                (name (match-string-no-properties 1))
                ((not (string-empty-p name)))
                (module (ymir-lsp--module)))
      (concat module "::" name))))

(defun ymir-lsp-test-at-point ()
  "Run the test at point, a parameterized one with all its cases."
  (interactive)
  (let ((filter (or (ymir-lsp--test-filter) (user-error "No named `__test' before point"))))
    (ymir-lsp--gyllir "test" "-f" (concat filter "*"))))

(defun ymir-lsp-test-file ()
  "Run the tests of the current file."
  (interactive)
  (ymir-lsp--gyllir "test" "-f" (concat (or (ymir-lsp--module) (user-error "Not in a gyllir package")) "::*")))

;;; The test file of a module

(defun ymir-lsp--test-candidates (rel layout)
  "Return the paths the test of the source module REL of LAYOUT can have."
  (if (equal rel (concat (nth 2 layout) ".yr"))
      (list (concat (nth 3 layout) ".yr"))
    (cons rel (when (string-match "\\`\\([^/]+\\)/\\(.+\\)\\'" rel)
                (let ((dir (match-string 1 rel)) (rest (match-string 2 rel)))
                  (list rest (concat dir "_test/" rest)))))))

(defun ymir-lsp--source-candidates (rel layout src)
  "Return the paths under SRC, the sources of LAYOUT, the test module REL can test."
  (if (equal rel (concat (nth 3 layout) ".yr"))
      (list (concat (nth 2 layout) ".yr"))
    (append (list rel)
            (when (string-match "\\`\\([^/]+\\)_test/" rel)
              (list (concat (match-string 1 rel) (substring rel (1- (match-end 0))))))
            (when (file-directory-p src)
              (mapcar (lambda (dir) (concat dir "/" rel))
                      (seq-filter (lambda (f) (file-directory-p (expand-file-name f src)))
                                  (directory-files src nil "\\`[^.]")))))))

(defun ymir-lsp--counterpart ()
  "Return the test file of the current module, or the module it tests, nil if none."
  (when-let* ((at (ymir-lsp--locate)))
    (let* ((layout (plist-get at :layout))
           (rel (plist-get at :rel))
           (dir (expand-file-name (if (plist-get at :test) (car layout) (nth 1 layout)) (plist-get at :root))))
      (seq-find #'file-regular-p
                (mapcar (lambda (f) (expand-file-name f dir))
                        (if (plist-get at :test)
                            (ymir-lsp--source-candidates rel layout dir)
                          (ymir-lsp--test-candidates rel layout)))))))

(defun ymir-lsp--create-test (at)
  "Offer to create the test file of the module located by AT, as yr-mode does."
  (let* ((root (plist-get at :root))
         (test (nth 1 (plist-get at :layout)))
         (segs (split-string (plist-get at :rel) "/"))
         (test-segs (yr--test-toggle-testify-first segs))
         (target (expand-file-name (string-join (cons test test-segs) "/") root)))
    (when (yes-or-no-p (format "%s does not exist. Create it? " target))
      (yr--test-toggle-create-test target (yr--test-toggle-module-name segs) (butlast test-segs)
                                   (file-name-sans-extension (car (last test-segs))) root test))))

(defun ymir-lsp-toggle-test-file ()
  "Open the test file of the current module, or the module it tests.
The directories are the ones of the `gyllir.toml' of the package, and the test of
a module without any is created."
  (interactive)
  (let ((at (or (ymir-lsp--locate) (user-error "Not in the sources or the tests of a gyllir package")))
        (file (ymir-lsp--counterpart)))
    (cond (file (find-file file))
          ((plist-get at :test) (user-error "No module tested by this file"))
          (t (ymir-lsp--create-test at)))))

;;;###autoload
(defun ymir-lsp-setup ()
  "Start the language server in the buffers of `yr-mode'."
  (add-hook 'project-find-functions #'ymir-lsp--project)
  (with-eval-after-load 'eglot
    (add-to-list 'eglot-server-programs '((yr-mode :language-id "ymir") . ymir-lsp-contact)))
  (with-eval-after-load 'yr-mode
    ;; It looks for the header of an error of rustc, and never returns on one of brokkr
    (remove-hook 'next-error-hook 'yrc-scroll-down-after-next-error)
    (define-key yr-mode-map [remap yr-format-buffer] #'ymir-lsp-format-buffer)
    (define-key yr-mode-map (kbd "M-s-l") #'ymir-lsp-format-buffer)
    (define-key yr-mode-map (kbd "M-T") #'ymir-lsp-toggle-test-file))
  (add-hook 'yr-mode-hook #'ymir-lsp-mode-setup))

(provide 'ymir-lsp)
;;; ymir-lsp.el ends here
