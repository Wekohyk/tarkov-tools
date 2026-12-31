BINARY := bin/tarkov-toolbox
ifeq ($(OS),Windows_NT)
BINARY := $(BINARY).exe
endif

.DEFAULT_GOAL := build
.PHONY: build-static build-web build test dev clean

web/node_modules/.toolbox-ready: web/package.json web/package-lock.json
	cd web && npm ci --no-audit --no-fund
	touch $@

build-web: web/node_modules/.toolbox-ready
	cd web && npm run build

build-static: web/node_modules/.toolbox-ready
	cd web && npm run build:static

build: build-web
	mkdir -p bin
	CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o $(BINARY) ./cmd/tarkov-toolbox

test: build-web
	cd web && npm test
	CGO_ENABLED=0 go vet ./...
	CGO_ENABLED=0 go test -count=1 ./...

dev: build-web
	CGO_ENABLED=0 go run ./cmd/tarkov-toolbox $(ARGS)

clean:
	rm -f bin/tarkov-toolbox bin/tarkov-toolbox.exe
	rm -rf internal/app/webdist/assets
	rm -f internal/app/webdist/index.html
