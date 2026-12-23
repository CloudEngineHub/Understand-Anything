# Contributing to Understand Anything

Thank you for your interest in contributing to Understand Anything! This document provides guidelines and instructions for contributing to the project.

## 🌟 Ways to Contribute

- **Bug Reports**: Found a bug? Open an issue with detailed reproduction steps
- **Feature Requests**: Have an idea? Share it in the issues section
- **Documentation**: Improve or translate documentation
- **Code**: Fix bugs, add features, or improve performance
- **Testing**: Write tests to improve code coverage

## 🚀 Getting Started

### Prerequisites

- Node.js >= 22 (developed on v24)
- pnpm >= 10 (pinned via `packageManager` field in root `package.json`)
- Git for version control

### Setup

1. **Fork and Clone**
   ```bash
   git clone https://github.com/YOUR_USERNAME/Understand-Anything.git
   cd Understand-Anything
   ```

2. **Install Dependencies**
   ```bash
   pnpm install
   ```

3. **Build Core Package**
   ```bash
   pnpm --filter @understand-anything/core build
   ```

4. **Run Tests**
   ```bash
   pnpm --filter @understand-anything/core test
   pnpm test
   ```

5. **Start Dashboard (Optional)**
   ```bash
   pnpm dev:dashboard
   ```

## 📝 Development Workflow

### 1. Create a Branch

Create a descriptive branch name:
```bash
git checkout -b feat/my-feature        # For new features
git checkout -b fix/bug-description    # For bug fixes
git checkout -b docs/update-readme     # For documentation
```

### 2. Make Changes

- Write clean, readable code
- Follow existing code style and conventions
- Add tests for new functionality
- Update documentation as needed

### 3. Test Your Changes

```bash
# Run all tests
pnpm --filter @understand-anything/core test
pnpm test

# Run linter
pnpm lint

# Build packages
pnpm build
```

#### Integration test execution

The root Vitest configuration runs at most four isolated workers. Incremental
analysis scenarios are registered by module-specific test entry points from
`tests/skill/understand/incremental-scenarios.mjs`. Each worker owns its temporary
repositories and cleanup hooks; every scenario runs once. Keep independently
scheduled modules separate when adding integration coverage.
Import-resolution scenarios use the same arrangement in
`tests/skill/understand/import-map-scenarios.mjs`, with separate entry points for
TypeScript, workspaces, language resolution, C#/Ruby contexts, and CLI contracts.

`tests/helpers/project-fixture.mjs` builds each distinct source baseline once per
test module and copies it into a separate directory for each scenario. Copies
have independent files, Git indexes, and metadata. Only preparation before the
operation under test is reusable; checkpoints, input identities, mutations,
publication, and failure recovery execute in each scenario's own project.

Behavioral scenarios call the same exported operations as the CLI: incremental
preparation, batching, structure extraction, materialization, completion, and
publication. These operations read and write each scenario's real project files.
CLI tests separately cover arguments, output, exit status, process isolation,
and failures. Single-concurrency structure preparation executes in process;
parallel preparation uses a Worker pool. Both modes produce the same persisted
structures and schedule.
Each Python batch merge uses one Node validation process for both validation
phases. The process rechecks current inputs and receipts before assembly and
validates the completed graph afterward. Failed validation stops the merge;
the caller closes and waits for the validation process on success or failure.

The scanner CLI and source-snapshot validation call the same `scanProject` function;
in-process verification rescans the current filesystem on every call.
Incremental preparation calls the same `extractImportMap` API as the import CLI.
Filesystem and publication entry points load only their required core modules.
Parser revisions retain build and grammar validation without evaluating parser
implementations until analysis is requested. Code analysis loads extractors only
for requested languages; Vue compilation loads only when parsing a Vue file.
Fingerprint creation uses `scripts/lib/fingerprint-runtime.mjs` to initialize
only the languages present in the requested paths. Non-code files retain their
content-only fingerprints without initializing a structural parser.

Publication, checkpoint, and Ruby incremental tests use
`tests/helpers/process.mjs` to bound each synchronous child process to 30 seconds.
A reusable worker supervises subprocesses while the test waits synchronously.
On timeout it terminates the process group on POSIX or runs `taskkill /T /F` on
Windows, and waits for process closure before returning an error and allowing
fixture cleanup. Both synchronous wrappers use this path, including when a test
expects the command to reject its input. These tests retain real Git repositories, parsers,
subprocesses, durable writes, and publication assertions.

CI runs one job on Ubuntu and one on Windows, without test shards. Each job
builds skill and viewer, runs core tests, runs the complete root suite once
(including viewer tests), and runs browser navigation and Python tests. Ubuntu
also runs lint. Each root test step has 10 minutes and each job has 20 minutes.
CI saves the JSON test results as `skill-test-results-<platform>` artifacts for
seven days.
Each job uses Node's
[module compile cache](https://nodejs.org/download/release/v22.23.3/docs/api/module.html#module-compile-cache)
under `.private/validation/compile-cache` within that job. This cache stores
compiled JavaScript, not test results or analysis outputs. To use the same cache
locally, set `NODE_COMPILE_CACHE` to an absolute directory under `.private` before
running `pnpm test`. Set `NODE_DISABLE_COMPILE_CACHE=1` for coverage collection.

Keep assertions about observable product behavior, file formats, platform
compatibility, and failure recovery. Dependency-import smoke checks and tests
that pin prose wording do not verify those behaviors. Measure changes with the
same Node version, worker count, and compile-cache state, recording Vitest JSON
reports and Actions job timings separately. A local test speedup does not
establish an end-to-end CI speedup.
The dependency installation runs the root `prepare` script to build core once.
CI builds viewer with `--reuse-core`, which verifies the existing core source and
output fingerprints before building the dashboard. Missing or stale core output
fails immediately. The default viewer build also builds core.
Browser validation uses Playwright's `chrome` channel and the real Google Chrome
installation supplied by the GitHub Ubuntu and Windows runner images. It records
the browser version and runs all navigation assertions without a browser download.
Its temporary directory is `.ci`, keeping Chromium's Unix socket paths
within the platform limit while keeping generated files inside the workspace.
Set `PLAYWRIGHT_BROWSER_CHANNEL=chrome` to use an installed Chrome locally; without
this setting, the navigation script uses Playwright's bundled Chromium.

### 4. Commit Your Changes

Write clear, descriptive commit messages:
```bash
git add .
git commit -m "feat: add keyboard shortcuts to dashboard"
```

**Commit Message Convention:**
- `feat:` - New feature
- `fix:` - Bug fix
- `docs:` - Documentation changes
- `style:` - Code style changes (formatting, etc.)
- `refactor:` - Code refactoring
- `test:` - Adding or updating tests
- `chore:` - Maintenance tasks

### 5. Push and Create Pull Request

```bash
git push origin your-branch-name
```

Then open a Pull Request on GitHub with:
- Clear title describing the change
- Detailed description of what changed and why
- Link to related issues (if any)
- Screenshots (for UI changes)

## 🧪 Testing Guidelines

### Large Repository Benchmarks

Use the [large monorepo benchmark](docs/benchmarks/large-monorepo.md) to collect
reproducible scale, timing, and memory reports from projects that are too large
for CI fixtures. The guide includes a pinned TensorFlow example and explains
which deterministic stages are measured.

### Writing Tests

- Use Vitest for testing
- Place tests in `__tests__` directories or `*.test.ts` files
- Aim for high test coverage for new features
- Test edge cases and error conditions

Example test structure:
```typescript
import { describe, it, expect } from 'vitest';

describe('MyFeature', () => {
  it('should do something', () => {
    // Arrange
    const input = 'test';

    // Act
    const result = myFunction(input);

    // Assert
    expect(result).toBe('expected');
  });
});
```

### Running Tests

```bash
# Run skill and dashboard tests from the repository root
pnpm test

# Run core package tests (excluded from the root suite)
pnpm --filter @understand-anything/core test

# Run tests in watch mode
pnpm --filter @understand-anything/core test --watch
```

Run both commands for the complete test coverage used by CI. The root Vitest config covers `tests/skill/`, plugin source, and dashboard tests; it excludes the core package. The skill package's own `test` script only prints a reminder to run `pnpm test` from the repository root.

All Vitest entry points share a 30-second timeout for test cases and lifecycle hooks through `understand-anything-plugin/vitest.shared.ts`. Tests inherit these defaults; benchmark cases that need additional time declare a longer timeout explicitly.

## 📚 Code Style Guidelines

### TypeScript

- Use TypeScript strict mode
- Define explicit types for function parameters and return values
- Avoid `any` type - use `unknown` if type is truly unknown
- Use interfaces for object shapes
- Use type aliases for unions and complex types

### Formatting

- The project uses ESLint for code quality
- Consistent indentation (2 spaces)
- Use meaningful variable and function names
- Keep functions small and focused

### React/Dashboard

- Use functional components with hooks
- Keep components focused and single-purpose
- Use Zustand for state management
- Follow the existing component structure

### Tech Stack

TypeScript, pnpm workspaces, React 18, Vite, TailwindCSS v4, React Flow, Zustand, web-tree-sitter, Fuse.js, Zod, Dagre

### File Organization

```
understand-anything-plugin/
├── packages/
│   ├── core/              # Core analysis engine
│   │   ├── src/
│   │   └── package.json
│   └── dashboard/         # React dashboard
│       ├── src/
│       │   ├── components/
│       │   ├── utils/
│       │   └── store.ts
│       └── package.json
├── src/                   # Plugin skills implementation
├── agents/                # AI agent prompts
└── skills/                # Skill definitions
```

## 🌍 Translation Guidelines

### Adding a New Language

1. Create `README.{language-code}.md` (e.g., `README.fr-FR.md`)
2. Translate all sections while maintaining formatting
3. Update main `README.md` to include language link
4. Keep technical terms in English where appropriate
5. Ensure all links still work

Example:
```markdown
<a href="README.md">English</a> | <a href="README.fr-FR.md">Français</a>
```

## 🐛 Bug Reports

When reporting bugs, include:

- **Description**: Clear description of the issue
- **Steps to Reproduce**: Detailed steps to reproduce the bug
- **Expected Behavior**: What you expected to happen
- **Actual Behavior**: What actually happened
- **Environment**: OS, Node version, pnpm version
- **Screenshots**: If applicable
- **Error Messages**: Full error output

## 💡 Feature Requests

When requesting features:

- **Use Case**: Describe the problem you're trying to solve
- **Proposed Solution**: How you envision the feature working
- **Alternatives**: Other solutions you've considered
- **Additional Context**: Any other relevant information

## 📋 Pull Request Checklist

Before submitting a PR, ensure:

- [ ] Code follows the project's style guidelines
- [ ] Core tests and root skill/dashboard tests pass (`pnpm --filter @understand-anything/core test` and `pnpm test`)
- [ ] New code has test coverage
- [ ] Documentation is updated (if needed)
- [ ] Commit messages follow convention
- [ ] PR description clearly explains changes
- [ ] No console.log or debug code left behind
- [ ] Branch is up to date with main

## 🤝 Code Review Process

1. **Automated Checks**: CI runs tests and linting
2. **Maintainer Review**: Project maintainers review the code
3. **Feedback**: Address any requested changes
4. **Approval**: Once approved, PR will be merged
5. **Cleanup**: Delete your branch after merge

## 📞 Getting Help

- **Issues**: For bugs and feature requests
- **Discussions**: For questions and general discussion
- **Documentation**: Check existing docs first

## 📄 License

By contributing, you agree that your contributions will be licensed under the MIT License.

## 🙏 Recognition

Contributors will be recognized in:
- GitHub contributors list
- Release notes (for significant contributions)
- Special mentions for exceptional contributions

---

**Thank you for contributing to Understand Anything! Your contributions help make code understanding accessible to everyone.** 🚀
