# syntax=docker/dockerfile:1

# Builds what a release publishes, the last stage holding nothing else:
#   docker build --output dist .
# writes in dist/ the .deb of the server, the .zip of the IntelliJ plugin, the .vsix of the VS Code
# extension and the .tar of the Emacs package. The toolchain is the one of YMIR_VERSION. The `test`
# stage runs the tests of the server, and the `install` stages install the .deb and the .tar.

FROM ubuntu:26.04 AS toolchain
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
        ca-certificates curl git build-essential libgmp-dev libmpfr-dev \
    && rm -rf /var/lib/apt/lists/*
COPY YMIR_VERSION /tmp/
RUN . /tmp/YMIR_VERSION \
    && curl -fsSL -o /tmp/brokkr.deb \
        "https://github.com/GNU-Ymir/bootstrap/releases/download/${BROKKR_VERSION}/brokkr_${BROKKR_VERSION}_amd64.deb" \
    && curl -fsSL -o /tmp/gyllir.deb \
        "https://github.com/GNU-Ymir/Gyllir/releases/download/${GYLLIR_VERSION}/gyllir_${GYLLIR_VERSION}_amd64.deb" \
    && apt-get update \
    && apt-get install -y --no-install-recommends /tmp/brokkr.deb /tmp/gyllir.deb \
    && rm -rf /tmp/*.deb /var/lib/apt/lists/*

FROM toolchain AS sources
WORKDIR /ymir-lsp
COPY gyllir.toml gyllir.lock ./
COPY src src

FROM sources AS test
COPY test test
COPY test_resources test_resources
RUN gyllir test

# On one thread: brokkr 1.22 generates code that crashes when it throws with several ones (YMI-506)
FROM sources AS server
RUN gyllir build --release --j 1
COPY packaging packaging
COPY tools tools
RUN tools/make-deb.sh /dist

FROM ubuntu:26.04 AS install-server
COPY --from=server /dist /dist
RUN apt-get update \
    && apt-get install -y --no-install-recommends /dist/*.deb \
    && ymir-lsp --version

FROM eclipse-temurin:21-jdk AS intellij
WORKDIR /ymir-lsp/intellij
COPY intellij .
RUN --mount=type=cache,target=/root/.gradle ./gradlew --no-daemon buildPlugin \
    && mkdir /dist && cp build/distributions/*.zip /dist/

FROM node:22 AS vscode
WORKDIR /ymir-lsp/vscode
COPY vscode/package.json vscode/package-lock.json vscode/.npmrc ./
RUN npm ci
COPY intellij/textmate ../intellij/textmate
COPY intellij/gdb ../intellij/gdb
COPY vscode .
RUN npm run test:unit
RUN mkdir /dist && npm run package -- --out /dist/

FROM ubuntu:26.04 AS emacs
RUN apt-get update \
    && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends emacs-nox \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /ymir-lsp
COPY gyllir.toml ./
COPY tools tools
COPY emacs emacs
RUN emacs -Q --batch -L emacs -l emacs/test/ymir-lsp-test.el -f ert-run-tests-batch-and-exit
RUN tools/make-emacs-tar.sh /dist

FROM emacs AS install-emacs
RUN emacs -Q --batch --eval '(package-install-file (car (file-expand-wildcards "/dist/*.tar")))' \
    && emacs -Q --batch -f package-initialize --eval '(ymir-lsp-setup)' \
        --eval '(progn (find-file "/tmp/a.yr") (unless (eq major-mode (quote yr-mode)) (error "%s for a .yr file" major-mode)))'

FROM scratch AS release
COPY --from=server /dist /
COPY --from=intellij /dist /
COPY --from=vscode /dist /
COPY --from=emacs /dist /
