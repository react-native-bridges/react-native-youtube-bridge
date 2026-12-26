# Contributing

Contributions are always welcome, no matter how large or small!

We want this community to be friendly and respectful to each other. Please follow it in all your interactions with the project. Before contributing, please read the [code of conduct](./CODE_OF_CONDUCT.md).

## Development workflow

Use the Node.js version in `.nvmrc` and the pnpm version in the root `package.json`.
From the repository root, install the workspace packages and the Expo example together.

```sh
nvm install
npm install --global "$(node -p "require('./package.json').packageManager")"
pnpm install --frozen-lockfile
pnpm build
```

The standalone `web/` app uses the Bun version pinned in `web/package.json`. Run `bun install --frozen-lockfile` from that directory.

The [example app](/example/) demonstrates usage of the library. You need to run it to test any changes you make.

It is configured to use the local version of the library, so any changes you make to the library's source code will be reflected in the example app. Changes to the library's JavaScript code will be reflected in the example app without a rebuild, but native code changes will require a rebuild of the example app.

You can use various commands from the root directory to work with the project.

To start the packager:

```sh
pnpm run example start
```

To run the example app on Android:

```sh
pnpm run example android
```

If you previously generated `example/ios` with Expo SDK 57, back up any native changes
before upgrading. SDK 58 generates a scene delegate and an updated Info.plist for iOS 27.
Run the following once from the repository root. The clean prebuild replaces the
generated iOS directory, so reapply any customizations from your backup afterward.

```sh
pnpm --dir example exec expo prebuild --clean --platform ios
```

To run the example app on iOS:

```sh
pnpm run example ios
```

To confirm that the app is running with the new architecture, you can check the Metro logs for a message like this:

```sh
Running "YoutubeBridgeExample" with {"fabric":true,"initialProps":{"concurrentRoot":true},"rootTag":1}
```

Note the `"fabric":true` and `"concurrentRoot":true` properties.

To run the example app on Web:

```sh
pnpm run example web
```

Make sure your code passes TypeScript and oxlint. Run the following to verify:

```sh
pnpm run typecheck
pnpm run lint
```

To fix formatting errors, run the following:

```sh
pnpm run format
```

Remember to add tests for your change if possible. Run the unit tests by:

```sh
pnpm run test
```

### Commit message convention

We follow the [conventional commits specification](https://www.conventionalcommits.org/en) for our commit messages:

- `fix`: bug fixes, e.g. fix crash due to deprecated method.
- `feat`: new features, e.g. add new method to the module.
- `refactor`: code refactor, e.g. migrate from class components to hooks.
- `docs`: changes into documentation, e.g. add usage example for the module..
- `test`: adding or updating tests, e.g. add integration tests using detox.
- `chore`: tooling changes, e.g. change CI config.

Our pre-commit hooks verify that your commit message matches this format when committing.

### Linting and tests

[oxlint](https://oxc.rs/docs/guide/usage/linter.html), [oxfmt](https://oxc.rs/docs/guide/usage/formatter.html), [TypeScript](https://www.typescriptlang.org/)

We use [TypeScript](https://www.typescriptlang.org/) for type checking, [oxlint](https://oxc.rs/docs/guide/usage/linter.html) for linting, [oxfmt](https://oxc.rs/docs/guide/usage/formatter.html) for formatting the code, and [Jest](https://jestjs.io/) for testing.

Our pre-commit hooks verify that the linter and tests pass when committing.

PR CI checks Expo compatibility against the installed SDK's bundled version ranges
and validates builds, types, tests, and example bundles. Current Expo recommendations
and security advisories are checked separately by the manually triggered
`Dependency health` workflow in GitHub Actions. Run it when reviewing dependency updates.

### Publishing to npm

We use [changesets](https://github.com/changesets/changesets) to make it easier to publish new versions. It handles common tasks like bumping version based on semver, creating tags and releases etc.

### Scripts

The `package.json` file contains various scripts for common tasks:

- `pnpm install`: setup project by installing dependencies.
- `pnpm run typecheck`: type-check files with TypeScript.
- `pnpm run lint`: lint files with oxlint.
- `pnpm run test`: run unit tests with Jest.
- `pnpm run example start`: start the Metro server for the example app.
- `pnpm run example android`: run the example app on Android.
- `pnpm run example ios`: run the example app on iOS.

### Sending a pull request

> **Working on your first pull request?** You can learn how from this _free_ series: [How to Contribute to an Open Source Project on GitHub](https://app.egghead.io/playlists/how-to-contribute-to-an-open-source-project-on-github).

When you're sending a pull request:

- Prefer small pull requests focused on one change.
- Verify that linters and tests are passing.
- Review the documentation to make sure it looks good.
- Follow the pull request template when opening a pull request.
- For pull requests that change the API or implementation, discuss with maintainers first by opening an issue.
