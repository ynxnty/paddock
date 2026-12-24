[package]
name = "paddock"
edition = "v0.13.3"
version = "0.1.0"

[dependencies]
ael = { path = ".gen/ael" }
packs = { path = ".gen/packs" }

[ael]
# Repository-relative globs excluded from source indexing.
ignore = [".agents/**", "dist/**", "drizzle.config.ts", "vitest.config.ts"]
