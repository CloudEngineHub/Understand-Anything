import { describe, it, expect, beforeEach, afterEach } from "vitest";
import ignore from "ignore";
import { generateStarterIgnoreFile } from "../ignore-generator";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

describe("generateStarterIgnoreFile", () => {
  let testDir: string;

  beforeEach(() => {
    testDir = join(tmpdir(), `ignore-gen-test-${Date.now()}`);
    mkdirSync(testDir, { recursive: true });
  });

  afterEach(() => {
    rmSync(testDir, { recursive: true, force: true });
  });

  it("generates commented language defaults with safe Swift matching for an empty project", () => {
    const content = generateStarterIgnoreFile(testDir);
    expect(content).toContain(".understandignore");
    expect(content).toContain("same as .gitignore");
    expect(content).toContain("Built-in defaults");
    expect(content).not.toContain("From .gitignore");
    expect(content).not.toContain("# __tests__/");
    expect(content).not.toContain("# .storybook/");
    expect(content).not.toContain("# fixtures/");
    const uncommented = content.split("\n").filter((line) => line.trim() && !line.startsWith("#"));
    expect(uncommented).toHaveLength(0);

    for (const pattern of [
      "*.snap", "*.test.*", "*.spec.*",
      "**/*Tests.cs", "**/*Test.cs", "**/*Fixture.cs", "**/*.Tests.csproj",
      "**/*Test.java", "**/*IT.java", "**/*Spec.kt", "**/src/test/**",
      "**/*_test.go",
      "**/*_test.cc", "**/*_test.cpp", "**/*_test.cxx", "**/*Test.cc", "**/*Test.cpp",
      "**/*_unittest.cc", "**/*_unittest.cpp", "**/*_browsertest.cc", "**/*_benchmark.cc", "**/*Benchmark.cpp",
      "**/test_*.py", "**/*_test.py", "**/tests.py", "**/conftest.py",
      "**/tests.rs", "**/test_*.rs", "**/*_test.rs", "**/bench_*.rs", "**/*_bench.rs",
      "**/*_spec.rb", "**/*_test.rb", "**/test_*.rb", "**/spec_helper.rb", "**/test_helper.rb", "**/rails_helper.rb",
    ]) {
      expect(content).toContain(`# ${pattern}`);
    }

    let previousHeaderIndex = -1;
    for (const label of ["JS / TS", "C# / .NET", "Java / Kotlin", "Go", "C++", "Python", "Rust", "Ruby", "Swift"]) {
      const headerIndex = content.indexOf(`# ${label}`);
      expect(headerIndex, label).toBeGreaterThan(previousHeaderIndex);
      previousHeaderIndex = headerIndex;
    }

    const swiftPatterns = content
      .split("\n")
      .map((line) => line.replace(/^#\s*/, "").trim())
      .filter((line) => line.endsWith(".swift"));
    expect(swiftPatterns.length).toBeGreaterThan(0);
    const matcher = ignore().add(swiftPatterns);
    for (const kept of [
      "Sources/App/Contest.swift",
      "Sources/App/Latest.swift",
      "Sources/App/Backtest.swift",
      "Sources/App/Protest.swift",
      "Sources/App/Contests.swift",
      "Sources/App/Inspec.swift",
      "Sources/Requests/LoginRequest.swift",
      "Sources/Interests/InterestPicker.swift",
      "Sources/Contests/ContestList.swift",
      "Sources/Protests/ProtestFeed.swift",
    ]) {
      expect(matcher.ignores(kept), `${kept} must not be ignored`).toBe(false);
    }
    for (const dropped of [
      "Tests/AppTests/AppTests.swift",
      "Tests/AppTests/Helpers.swift",
      "Tests/File.swift",
      "Modules/Feature/Tests/A.swift",
      "SignalServiceKit/tests/CryptoTest.swift",
      "Specs/LoginSpec.swift",
    ]) {
      expect(matcher.ignores(dropped), `${dropped} must be ignored`).toBe(true);
    }
  });

  it("all suggestions are commented out", () => {
    mkdirSync(join(testDir, "__tests__"), { recursive: true });
    mkdirSync(join(testDir, "docs"), { recursive: true });
    const content = generateStarterIgnoreFile(testDir);
    const lines = content.split("\n").filter((l) => l.trim() && !l.startsWith("#"));
    expect(lines).toHaveLength(0);
  });

  it("suggests __tests__ when directory exists", () => {
    mkdirSync(join(testDir, "__tests__"), { recursive: true });
    const content = generateStarterIgnoreFile(testDir);
    expect(content).toContain("# __tests__/");
  });

  it("suggests docs when directory exists", () => {
    mkdirSync(join(testDir, "docs"), { recursive: true });
    const content = generateStarterIgnoreFile(testDir);
    expect(content).toContain("# docs/");
  });

  it("suggests test and tests when they exist", () => {
    mkdirSync(join(testDir, "test"), { recursive: true });
    mkdirSync(join(testDir, "tests"), { recursive: true });
    const content = generateStarterIgnoreFile(testDir);
    expect(content).toContain("# test/");
    expect(content).toContain("# tests/");
  });

  it("suggests fixtures when directory exists", () => {
    mkdirSync(join(testDir, "fixtures"), { recursive: true });
    const content = generateStarterIgnoreFile(testDir);
    expect(content).toContain("# fixtures/");
  });

  it("suggests examples when directory exists", () => {
    mkdirSync(join(testDir, "examples"), { recursive: true });
    const content = generateStarterIgnoreFile(testDir);
    expect(content).toContain("# examples/");
  });

  it("suggests .storybook when directory exists", () => {
    mkdirSync(join(testDir, ".storybook"), { recursive: true });
    const content = generateStarterIgnoreFile(testDir);
    expect(content).toContain("# .storybook/");
  });

  it("suggests migrations when directory exists", () => {
    mkdirSync(join(testDir, "migrations"), { recursive: true });
    const content = generateStarterIgnoreFile(testDir);
    expect(content).toContain("# migrations/");
  });

  it("suggests scripts when directory exists", () => {
    mkdirSync(join(testDir, "scripts"), { recursive: true });
    const content = generateStarterIgnoreFile(testDir);
    expect(content).toContain("# scripts/");
  });

  describe("multi-language test directory detection", () => {
    it("suggests PascalCase Tests/ via case-insensitive match", () => {
      mkdirSync(join(testDir, "Tests"), { recursive: true });
      const content = generateStarterIgnoreFile(testDir);
      // On-disk casing is preserved in the suggestion.
      expect(content).toContain("# Tests/");
    });

    it("suggests UnitTests/ via case-insensitive match", () => {
      mkdirSync(join(testDir, "UnitTests"), { recursive: true });
      const content = generateStarterIgnoreFile(testDir);
      expect(content).toContain("# UnitTests/");
    });

    it("suggests IntegrationTests/ via case-insensitive match", () => {
      mkdirSync(join(testDir, "IntegrationTests"), { recursive: true });
      const content = generateStarterIgnoreFile(testDir);
      expect(content).toContain("# IntegrationTests/");
    });

    it("suggests C# project-suffix .Tests/ directories", () => {
      mkdirSync(join(testDir, "MyApp.Tests"), { recursive: true });
      const content = generateStarterIgnoreFile(testDir);
      expect(content).toContain("# MyApp.Tests/");
    });

    it("suggests C# project-suffix .UnitTests/ directories", () => {
      mkdirSync(join(testDir, "MyApp.UnitTests"), { recursive: true });
      const content = generateStarterIgnoreFile(testDir);
      expect(content).toContain("# MyApp.UnitTests/");
    });

    it("suggests C# project-suffix .IntegrationTests/ directories", () => {
      mkdirSync(join(testDir, "MyApp.IntegrationTests"), { recursive: true });
      const content = generateStarterIgnoreFile(testDir);
      expect(content).toContain("# MyApp.IntegrationTests/");
    });

    it("ignores files that happen to share a detected name", () => {
      writeFileSync(join(testDir, "tests"), "not a directory");
      const content = generateStarterIgnoreFile(testDir);
      expect(content).not.toContain("# tests/");
    });

    it("suggests singular unittest/ (mongo-style)", () => {
      mkdirSync(join(testDir, "unittest"), { recursive: true });
      const content = generateStarterIgnoreFile(testDir);
      expect(content).toContain("# unittest/");
    });

    it("suggests benchmark/ directories", () => {
      mkdirSync(join(testDir, "benchmark"), { recursive: true });
      const content = generateStarterIgnoreFile(testDir);
      expect(content).toContain("# benchmark/");
    });

    it("suggests benchmarks/ directories", () => {
      mkdirSync(join(testDir, "benchmarks"), { recursive: true });
      const content = generateStarterIgnoreFile(testDir);
      expect(content).toContain("# benchmarks/");
    });

    it("suggests bench/ directories", () => {
      mkdirSync(join(testDir, "bench"), { recursive: true });
      const content = generateStarterIgnoreFile(testDir);
      expect(content).toContain("# bench/");
    });

    it("suggests benches/ directories (Cargo convention)", () => {
      mkdirSync(join(testDir, "benches"), { recursive: true });
      const content = generateStarterIgnoreFile(testDir);
      expect(content).toContain("# benches/");
    });

    it("suggests spec/ directories (RSpec convention)", () => {
      mkdirSync(join(testDir, "spec"), { recursive: true });
      const content = generateStarterIgnoreFile(testDir);
      expect(content).toContain("# spec/");
    });
  });

  describe("language-specific directory detection", () => {
    it("suggests Xcode target dirs by real name, only when they exist", () => {
      mkdirSync(join(testDir, "MyAppTests"), { recursive: true });
      mkdirSync(join(testDir, "MyAppUITests"), { recursive: true });
      const content = generateStarterIgnoreFile(testDir);
      expect(content).toContain("# MyAppTests/");
      expect(content).toContain("# MyAppUITests/");
      // Not speculatively globbed for projects that have no such dir.
      expect(generateStarterIgnoreFile(join(testDir, "nope"))).not.toContain(
        "MyAppTests/",
      );
    });

    it("surfaces a production *tests dir under its real name, not silently", () => {
      // Contests/ does match the unanchored suffix rule — that is acceptable
      // only because the user sees this exact line and can leave it commented.
      mkdirSync(join(testDir, "Contests"), { recursive: true });
      const content = generateStarterIgnoreFile(testDir);
      expect(content).toContain("# Contests/");
    });

    it("ignores a file whose name would match a suffix-glob", () => {
      writeFileSync(join(testDir, "MyApp.Tests"), "not a directory");
      const content = generateStarterIgnoreFile(testDir);
      expect(content).not.toContain("# MyApp.Tests/");
    });
  });

  describe(".gitignore integration", () => {
    it("includes non-default .gitignore patterns as commented suggestions", () => {
      writeFileSync(join(testDir, ".gitignore"), ".env\nsecrets/\n*.pyc\n");
      const content = generateStarterIgnoreFile(testDir);
      expect(content).toContain("From .gitignore");
      expect(content).toContain("# .env");
      expect(content).toContain("# secrets/");
      expect(content).toContain("# *.pyc");
      const lines = content.split("\n").filter((line) => line.trim() && !line.startsWith("#"));
      expect(lines).toHaveLength(0);
    });

    it("excludes .gitignore patterns already in defaults", () => {
      writeFileSync(join(testDir, ".gitignore"), "node_modules/\ndist/\n.env\n");
      const content = generateStarterIgnoreFile(testDir);
      // .env is not in defaults, should appear
      expect(content).toContain("# .env");
      // node_modules/ and dist/ are in defaults, should not appear in .gitignore section
      const gitignoreSection = content.split("From .gitignore")[1]?.split("---")[0] ?? "";
      expect(gitignoreSection).not.toContain("node_modules");
      expect(gitignoreSection).not.toContain("dist");
    });

    it("skips .gitignore comments and blank lines", () => {
      writeFileSync(join(testDir, ".gitignore"), "# a comment\n\n.env\n  \n");
      const content = generateStarterIgnoreFile(testDir);
      expect(content).toContain("# .env");
      // Should not include the original comment as a pattern
      const gitignoreSection = content.split("From .gitignore")[1]?.split("---")[0] ?? "";
      expect(gitignoreSection).not.toContain("a comment");
    });

    it("handles .gitignore with trailing-slash normalization for defaults", () => {
      // "dist" without trailing slash should still match "dist/" default
      writeFileSync(join(testDir, ".gitignore"), "dist\ncoverage\n.env\n");
      const content = generateStarterIgnoreFile(testDir);
      expect(content).toContain("From .gitignore");
      // Extract lines between the .gitignore header and the next section header
      const lines = content.split("\n");
      const headerIdx = lines.findIndex((l) => l.includes("From .gitignore"));
      const nextSectionIdx = lines.findIndex((l, i) => i > headerIdx && l.startsWith("# ---"));
      const sectionLines = lines.slice(headerIdx + 1, nextSectionIdx === -1 ? undefined : nextSectionIdx);
      const patterns = sectionLines.filter((l) => l.startsWith("# ") && !l.startsWith("# ---")).map((l) => l.slice(2));
      expect(patterns).toContain(".env");
      expect(patterns).not.toContain("dist");
      expect(patterns).not.toContain("coverage");
    });

    it("omits .gitignore section when all patterns are covered by defaults", () => {
      writeFileSync(join(testDir, ".gitignore"), "node_modules/\ndist/\n*.lock\n");
      const content = generateStarterIgnoreFile(testDir);
      expect(content).not.toContain("From .gitignore");
    });

  });
});
