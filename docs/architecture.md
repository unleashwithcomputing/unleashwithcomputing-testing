# Architecture

## Overview

UNLEASHWITHCOMPUTING Testing Framework validates student lab submissions against declarative requirements. It supports HTML, CSS, JavaScript, React, and Node.js/Express backend assertion types through a modular, pluggable architecture.

## Pipeline

```
CLI (bin/unleashwithcomputing-test.js)
  -> src/cli/index.js (start)
    -> src/cli/parser.js (parse arguments)
    -> src/cli/commands.js (route command)
      -> src/core/detect-lab.js (find unleashwithcomputing.json in cwd)
        -> src/core/runner.js (main orchestration, awaits async results since v1.2.1)
        -> src/core/lab.js (load & validate lab config)
        -> src/providers/local-provider.js (find private-tests/requirements.json)
        -> src/core/load-requirements.js (read & validate requirements)
        -> src/core/load-html.js (read learner entry file)
        -> src/core/js-execution-engine.js (create JS engine when JS assertions exist; HTML entries always create a jsdom instance, v1.2.3)
        -> src/core/react-engine.js (create React engine when React assertions exist, v1.3.0)
        -> src/core/backend-engine.js (create backend engine when backend assertions exist, v1.4.0)
        -> src/core/execute-requirements.js (run each assertion; may return a Promise)
          -> For HTML assertions: Cheerio parses HTML -> assertion function
          -> For CSS assertions: jsdom renders HTML+CSS -> computed style check
          -> For JS assertions: sandboxed vm context -> state inspection
            -> src/assertions/index.js (lookup assertion by type)
              -> elements.js / attributes.js / count.js / text.js / semantic.js / structure.js
              -> css/index.js (dispatches to sub-modules)
                -> css/base.js (toHaveCSS, toHaveStyles)
                -> css/flexbox.js / css/grid.js / css/typography.js
                -> css/colors.js / css/spacing.js / css/layout.js
                -> css/borders.js / css/visibility.js
              -> javascript/index.js (dispatches to JS sub-modules, v1.2.0)
                -> javascript/variables.js
                -> javascript/functions.js (dispatches async assertions to async.js, v1.2.1)
                -> javascript/async.js (async assertions, v1.2.1)
                -> javascript/arrays.js
                -> javascript/objects.js
                -> javascript/dom.js
                -> javascript/events.js
                -> javascript/fetch.js
                -> javascript/json.js
              -> backend/index.js (dispatches to backend sub-modules, v1.4.0)
                -> backend/static-assertions.js (dependency, script, fileExists, folderExists, export, module, passwordHash)
                -> backend/express-assertions.js (route, router, middleware)
                -> backend/request-assertions.js (server, request, crud)
                -> backend/authentication-assertions.js (register → login → token → authenticated request)
            -> src/assertions/expect.js (wrap result)
          -> src/core/results.js (createResult / createResultCollection)
        -> src/reporter/console-reporter.js (print formatted output)
          -> src/reporter/colors.js (ANSI coloring)
```

## CSS Rendering

CSS assertions use jsdom to render the HTML with full CSS support:

1. HTML is parsed by jsdom (simulating a browser environment)
2. External stylesheets (`<link rel="stylesheet">`) are loaded from disk
3. Embedded `<style>` blocks are applied
4. Inline `style` attributes are applied
5. `window.getComputedStyle(element)` returns the final computed style

This approach validates the actual rendered output, accounting for:
- Inheritance
- Shorthand property expansion
- CSS cascade and specificity
- Media queries (via viewport switching)
- Browser default styles

## JavaScript Execution Engine (v1.2.0)

JavaScript assertions evaluate student code in a sandboxed environment:

1. A `jsdom` window is created with a minimal HTML document (or loaded from the lab's entry file)
2. A Node.js `vm` context is created with the jsdom window as its global object
3. Browser APIs (`document`, `window`, `addEventListener`, etc.) are provided from jsdom
4. `fetch` is replaced with a mock that records calls (no real network requests)
5. `JSON.parse` and `JSON.stringify` are intercepted to track usage
6. `console.log` output is captured for inspection
7. Student code is executed via `vm.Script.runInContext()` with a 5-second timeout

After execution, the engine exposes:
- `getValue(expr)` — evaluates an expression in the sandbox and returns `{ exists, value }`
- `evaluate(expr)` — evaluates an expression directly
- `fetchCalls` — array of recorded fetch calls
- `jsonParseCalls` / `jsonStringifyCalls` — recorded JSON method calls
- `consoleOutput` — captured console output
- `document` — the jsdom document (for DOM assertions)
- `listenerRegistry` — recorded student event listeners
- `getListeners(target, eventType)` — listeners recorded for a specific target/event pair

### Event Listener Tracking (v1.2.4)

Browsers do not expose registered listeners, so `events` assertions need their own tracking. `js-execution-engine.js` intercepts `addEventListener` and `removeEventListener` on the shared `EventTarget.prototype` — every target (window, document, elements) inherits from it, so one patch covers all of them. Records are `{ target, event, callback }` and live only inside the test environment; student code is never modified.

Only callbacks created inside the student's `vm` realm are tracked. jsdom's internal machinery (for example the `@asamuzakjp/dom-selector` engine, which lazily registers window listeners on the first selector query) registers host-realm functions, and those would pollute the registry — the realm check (`callback.constructor !== Function`) keeps the registry limited to listeners the student actually registered. A matching `removeEventListener` call removes the record, so `listenerExists` fails after a listener has been removed.

## HTML Entry Execution (v1.2.3)

DOM assertions and every other JavaScript assertion type execute against the **same jsdom instance** that ran the student's scripts. The execution lifecycle for an HTML entry (`"entry": "starter/index.html"`) is:

1. `runner.js` reads the entry HTML and checks the requirements for any JavaScript assertion type (`variable`, `function`, `array`, `object`, `dom`, `event`, `events`, `fetch`, `json`, `console`) via the shared registry in `src/constants/assertion-types.js`. If at least one exists, the engine is always initialized — even when the HTML contains no scripts at all.
2. `createJSEngineFromHTML()` (in `js-execution-engine.js`) loads the HTML into a single `JSDOM` instance. The engine exposes a browser-like sandbox: `window`, `document`, `HTMLElement`, `Element`, `Node`, `Event`, `CustomEvent`, `navigator`, `localStorage`, `sessionStorage`, plus timers, events, the mocked `fetch`, intercepted `JSON`, and captured `console`.
3. `extractScriptCode()` walks `<script>` tags in document order. Linked scripts (`src`) are resolved relative to the HTML file and read from disk; inline scripts are collected as-is. Empty script tags are skipped.
4. The combined script code executes **exactly once** in a Node `vm` context over the jsdom window. All scripts share one global scope, preserving browser-like declaration order.
5. Assertions run against the engine: DOM assertions (`dom`, `event`, `events`) query the live `document`; `variable`/`function`/`array`/`object` inspect the sandbox; `fetch`/`json`/`console` read the recorded calls and output. No second DOM or second engine is created.
6. A runtime error in student code is captured on the engine (`executionError`); every JS assertion then fails with a "JavaScript error prevented evaluation" result instead of crashing the run.

Pure HTML labs without JavaScript assertions never create an engine — they continue to parse with Cheerio exactly as before.

## Asynchronous JavaScript Execution (v1.2.1)

Async support extends the existing `function` assertion type. When `check.assertion` is one of `returnsPromise`, `resolves`, `rejects`, or `rejectsWith`, `javascript/functions.js` delegates to `javascript/async.js` instead of running the synchronous return-value check.

### Execution Flow

1. The assertion resolves the named function via `engine.getValue(name)`.
2. The function is called with `check.args` (defaults to `[]`).
3. The returned value must be a Promise (`then` + `catch` callables) — otherwise the assertion fails with a clear "must return a Promise" message. A synchronous throw is reported as a failure, never treated as a rejection.
4. `returnsPromise` stops here and passes.
5. For `resolves`, `rejects`, and `rejectsWith`, the Promise is awaited through `withTimeout()`.
6. The settled outcome is compared:
   - `resolves` — deep equality via `src/utils/deep-equal.js` (primitives, objects, arrays at any depth; prototypes are ignored so sandbox values compare correctly against plain JSON expectations).
   - `rejects` — any rejection passes.
   - `rejectsWith` — the rejection message (via `reason.message` when present) must equal `check.value`.

### Promise Handling

Promises created inside the `vm` sandbox are native promises (the sandbox exposes the host `Promise`), so `await` works across the sandbox boundary with no special bridging. Values that cross the boundary are compared with `deepEqual`, which deliberately ignores prototypes so object literals produced in the sandbox match JSON values from the requirements file.

### Timeout Handling

Every awaited assertion is raced against a timeout so a promise that never settles cannot hang a test run:

- Default timeout: `3000ms`, defined in `src/constants/async.js` (`ASYNC_TIMEOUT_MS`). Because it lives in a constants module, future framework versions can change it without altering any assertion schema.
- `src/utils/async.js` provides `withTimeout(promise, ms)` and `AsyncTimeoutError`.
- The timer is cleared as soon as the promise settles, and late rejections (after the timeout already fired) are neutralized so they never surface as unhandled promise rejections.
- Timeouts fail with a learner-friendly message: `Function "name" did not settle within 3000ms. Make sure it returns a Promise that resolves or rejects.`

### Execution Lifecycle

`src/core/runner.js` is the only lifecycle owner:

1. `run(labDirectory)` is now `async` and `await`s the outcome of every requirement.
2. `executeRequirement` returns a plain result object for synchronous assertions and a `Promise` for asynchronous ones — callers that only use synchronous assertions see no API change.
3. Synchronous and asynchronous assertions can therefore coexist in the same requirements file; the runner awaits each result before moving to the next, preserving deterministic order.
4. The CLI (`src/cli/commands.js`) awaits `run()` before reporting.

### React Component Testing (v1.3.0)

`src/core/react-engine.js` is a second execution engine built on top of the async lifecycle:

- **Bundling** — student `.jsx` files are bundled with esbuild (`format: "cjs"`, `platform: "browser"`, `jsx: "automatic"`). `react`, `react-dom`, `react-dom/client`, `react/jsx-runtime`, and `react-router-dom` are external; css/svg/png/etc. get empty loaders. Bundles are cached by absolute path.
- **Sandbox execution** — the bundle runs in a `vm` context whose `require` shim serves the host's real React/react-dom/react-router-dom instances (host-realm modules, same approach as react-testing-library). `window`, `document`, `navigator`, `HTMLElement`, `Element`, and `Node` are installed as host globals before rendering; `IS_REACT_ACT_ENVIRONMENT = true` enables React 19's `act()`.
- **Rendering** — `renderComponent` resolves the export (`getComponent`), wraps it in a `MemoryRouter` when the check asks for routing, and renders inside `act()` (`src/assertions/react/render.js`). A component that throws while rendering is captured (act rethrows it, the try/catch converts it to `{ container: null, error }`) instead of crashing the run. A `reportError` sink and window "error" listener collect async failures.
- **Interactions** — `src/assertions/react/fire.js` simulates clicks, typing, selection, submit, and reset inside `act()`. Controlled inputs follow React 19's change-event machinery: a `focusin` dispatch makes the input React's active element, the native value setter updates the DOM value, and a `keydown` dispatch triggers the change handler through the input-event polyfill. jsdom's missing `attachEvent`/`detachEvent` (used by React's value-change watcher) is shimmed onto `HTMLElement.prototype` in `environment.js`. Since v1.3.2 every interaction subtype (`click`, `type`, `change`, `select`, `submit`, `reset`) accepts `check.fetch` mocks (installed before render) and settles pending timers/fetch responses after the interaction, so UI updates driven by `POST`/`PUT`/`DELETE` responses are committed before expectations run. `verifyExpect` (`src/assertions/react/interactions.js`) evaluates multiple expectations against the whole container — `hasNoText`, `missingItem`, `text`, `hasItem`, `selector`+`value`, `selector`+`checked` — while the legacy single-rule `selector`+`text` form stays an exact element-text match.
- **Fetch mocking** — `src/assertions/react/fetch.js` intercepts `window.fetch` for the sandbox. Mocks are installed *before* `renderComponent` so `useEffect` fetches issued during the render flush hit the mock. Since v1.3.2 route keys may be method-prefixed (`"POST /api/users"`); `resolveFetchMock(mocks, url, method)` resolves each request by trying, in order: the best method-prefixed route for the request method (longest URL substring), an exact plain URL key, the longest plain URL substring, then the `"*"` catch-all. Scenarios are `success`/`error`/`empty`/`loading`; unmatched URLs resolve to a successful empty response so components render their fallback state. Every call is recorded on `engine.fetchCalls` as `{ url, method, headers, body }` (`body` stays the raw string, `null` when absent), and `parseMethodRouteKey`/`fetchCallMatches` (`src/assertions/react/fetch.js`) match recorded calls back to mock keys — plain keys match any method, method-prefixed keys require both.
- **Dispatch** — requirements with `"type": "react"` are routed by `check.subtype` through `reactAssertions` (`src/assertions/react/index.js`), a separate map from the generic `assertions` map (generic `count`/`fetch` keys would collide). The runner creates the React engine when any requirement has a React type, regardless of the entry extension.

## Assertion Registry

Assertions are registered in `src/assertions/index.js` under the `assertions` map. The `check.type` field in requirements.json selects which assertion to execute.

The set of JavaScript, CSS, React, and Backend types is defined once in `src/constants/assertion-types.js`. `execute-requirements.js`, `runner.js`, and `validate-requirement.js` all import from it, so registering a new type there automatically makes the runner initialize the matching engine when any requirement uses it.

HTML assertions use types like `element`, `attribute`, `text`, `count`, `semantic`, `structure`.

CSS assertions use `type: "css"` and dispatch to sub-modules based on `check.assertion`, `check.property`, or `check.styles` fields.

JavaScript assertions (v1.2.0, async extensions v1.2.1, HTML entry execution v1.2.3, events v1.2.4) use dedicated types: `variable`, `function`, `array`, `object`, `dom`, `event`, `events`, `fetch`, `json`, `console`. Each type maps to its own module in `src/assertions/javascript/`. The `events` type dispatches to `javascript/events.js`, which also exports the legacy `event` assertion so both types stay registered in `javascript/index.js`.

React assertions (v1.3.0, source analysis v1.3.1, CRUD v1.3.2) use `type: "react"` and dispatch to `src/assertions/react/index.js` by `check.subtype` (43 subtypes covering render checks, interactions, effects/fetch, routing, static source analysis, and CRUD request verification). Validation lives in `validateReactRequirement` (`src/core/validate-requirement.js`), which shares the field conventions of the other types.

Backend assertions (v1.4.0) use `type: "backend"` and dispatch to `src/assertions/backend/index.js` by `check.subtype` (15 subtypes: `backendProject`, `dependency`, `script`, `fileExists`, `folderExists`, `export`, `module`, `passwordHash`, `route`, `router`, `middleware`, `server`, `request`, `crud`, `authentication`). Validation lives in `validateBackendRequirement` (`src/core/validate-requirement.js`), which enforces the per-subtype field rules and the shared `env`/`command`/`entry`/`startupTimeoutMs` conventions. HTTP methods are restricted to the `SUPPORTED_HTTP_METHODS` set from `src/constants/backend.js`.

### React Source Analysis (v1.3.1)

v1.3.1 adds ten static subtypes — `effect`, `dependencyArray`, `cleanup`, `customHook`, `imports`, `fileExists`, `folderExists`, `route`, `routeParam`, `navLink` — that assess the remaining React labs (effects, API integration, router, custom hooks, project architecture) without bundling or rendering.

- **AST parsing** — `src/assertions/react/ast.js` wraps `@babel/parser` (`sourceType: "module"`, `jsx` plugin) and `@babel/traverse`. `parseSource()` never throws: parse failures are returned as `{ ast: null, error }` so assertions produce descriptive failure messages. Helpers cover imports (`getImportSources`, `importsModule`, `importsName`), hook calls (`findHookCalls`, `findUseEffectCalls`, `getHookName` — accepts both `useEffect(...)` and `React.useEffect(...)`), effect shape (`hasDependencyArray`, `hasCleanup`), exports (`getExportedFunctions`), JSX (`findJsxElements`, `getJsxAttribute`), and subtree scans (`callsAHook` — a manual recursive walk because Babel 8's `traverse()` requires scope/parentPath outside a Program).
- **Assertions** — `src/assertions/react/ast-assertions.js` implements the ten subtypes with the standard `(engine, requirement) => result` signature. Only `engine.fileExists`, `engine.readFile`, `engine.resolve`, and the new `engine.directoryExists` are used; no bundling occurs. The engine's `directoryExists()` (`src/core/react-engine.js`) uses `fs.statSync` so `folderExists` rejects file paths.
- **Validation** — `src/core/validate-requirement.js` registers the subtypes in `REACT_ASSERTION_SUBTYPES`; nine of them join `COMPONENT_REQUIRED_SUBTYPES`. `imports` requires a non-empty string `expect` array, `route`/`routeParam` require a non-empty string `path`, `navLink` requires a non-empty string `expect`, and `fileExists`/`folderExists` require a non-empty string `path` (they are the only new subtypes that do not take a `component`).
- **Why an AST** — source assertions never match on strings or regular expressions, so reformatting student code (whitespace, quotes, line breaks) cannot change results. New static checks are added by writing new helpers in `ast.js` rather than new regexes.
- **Tests** — `tests/react-effects.test.js`, `tests/react-custom-hooks.test.js`, `tests/react-router-advanced.test.js`, and `tests/react-project-structure.test.js` cover passing, failing, validation, and full-runner integration cases. `tests/helpers/react-lab-fixtures.js` holds the shared fixtures (`EFFECT_APP_JSX`, `CUSTOM_HOOK_JSX`, `IMPORTS_APP_JSX`, `ROUTED_NAVLINK_APP_JSX`, and failure variants).

### React CRUD Assertions (v1.3.2)

v1.3.2 adds CRUD support for the React API labs: method-aware fetch mocking, request recording, request-inspecting assertions, list content checks, and multi-expectation interactions.

- **Method-aware mocking** — `src/assertions/react/fetch.js` parses method-prefixed route keys (`"POST /api/users"`) with `parseMethodRouteKey` (a regex anchored at the start of the key; `"HEAD /api"` style unknown verbs are rejected at validation, never silently treated as URLs). `resolveFetchMock(mocks, url, method)` implements the precedence: method-prefixed route for the request method with the longest URL substring, then exact plain URL key, then longest plain URL substring, then `"*"`. `fetchCallMatches(call, key)` applies the same semantics when matching recorded calls against route keys.
- **Request recording** — the sandbox `fetch` in `src/core/react-engine.js` records `{ url, method, headers, body }` (raw body string, `null` when absent) on `engine.fetchCalls` before resolving the mock, so request assertions never depend on what the mock served.
- **Request assertions** — `src/assertions/react/fetch-assertions.js` adds `method` and `requestBody`. Both may trigger the request via `check.selector` (clicks the first match, e.g. an edit/delete button) and/or `check.values` (fills the matching fields and submits the enclosing form, e.g. a create form). `method` requires `check.expect.method` (GET/POST/PUT/PATCH/DELETE) and `check.expect.url`; `requestBody` deep-equals the parsed body against `check.expect` via `parseRequestBody` (JSON strings decoded; non-JSON bodies compared raw, so string bodies need no quoting). Failure messages list every recorded request (`METHOD url with body ...`) so learners see what their code actually sent.
- **List content assertions** — `src/assertions/react/render-assertions.js` adds `hasItem`, `missingItem`, and `hasNoText`, sharing one `listContentAssertion(engine, requirement, kind)` helper. Each renders with `check.fetch` mocks installed, settles, then checks the whole container: `hasItem` requires the text, `missingItem`/`hasNoText` require its absence (any occurrence fails).
- **Multi-expectation interactions** — `src/assertions/react/interactions.js` reworked `verifyExpect` to evaluate several rules per interaction (see the engine section above), `installFetchMocks`/`settle` (up to eight macro-task rounds) wired into all six interaction subtypes, and exported `formForValues`/`fillAndSubmitValues` so `click`/`submit` can drive form submission.
- **Validation** — `src/core/validate-requirement.js` registers the five new subtypes in `REACT_ASSERTION_SUBTYPES` (all join `COMPONENT_REQUIRED_SUBTYPES`); `hasItem`/`missingItem`/`hasNoText` require `text`; `method` requires the method/url expect; `requestBody` requires a non-empty object expect; `validateFetchRoutes` rejects unknown method prefixes, non-number `status`, and invalid `scenario` values; interaction subtypes validate optional `check.fetch`.
- **Tests** — `tests/react-fetch-methods.test.js`, `tests/react-crud-assertions.test.js`, `tests/react-crud-validation.test.js`, and `tests/react-crud-integration.test.js` cover route resolution, request matching, assertion pass/fail messages, validation, and full-runner labs (a 9-requirement passing lab and a 3-requirement failing lab). `CRUD_USERS_APP_JSX` in `tests/helpers/react-lab-fixtures.js` is the shared full-CRUD fixture (GET list, POST create, PUT edit via `[data-action='edit']` + `#edit-name`, DELETE via `[data-action='delete']`). A runnable example lives in `examples/react-crud/` (16 requirements, all passing).

### Backend Engine (v1.4.0)

`src/core/backend-engine.js` is a third execution engine: it spawns the learner's Node.js/Express server as a real child process and exercises it with real HTTP requests — no mocks, no source-string matching.

- **Startup** — the runner creates the engine lazily on the first backend requirement and starts the server once per run. The command is `check.command` (e.g. `"npm start"`) or defaults to `node <entry>` (from `check.entry` or the lab config). A free test port is reserved by binding an ephemeral server on `127.0.0.1` and reading its port, then the child is spawned with `process.env.PORT` set to that port (framework-managed; `check.env` can never override it). `NODE_PATH` includes the framework's own `node_modules` so labs can resolve `express` even without a local install.
- **Readiness** — the engine polls the test port every `100ms` until the server accepts a connection (`STARTUP_TIMEOUT_MS`, default 15s). A premature exit produces a learner-friendly failure with the captured stdout/stderr tail (bounded to `MAX_OUTPUT_CHUNKS` chunks / `MAX_DIAGNOSTIC_CHARS` characters).
- **HTTP client** — `request(check)` issues one request against `127.0.0.1:<port>` with method, path, query, JSON body, and headers; `REQUEST_TIMEOUT_MS` (10s) aborts hung requests. `evaluateResponseExpectation` (`src/assertions/backend/expect.js`) deep-compares `status`, `json` (boolean), `body`, and `headers` against `check.expect`.
- **CRUD workflows** — `crud` (`src/assertions/backend/request-assertions.js`) runs an ordered list of steps, stopping at the first failure with the step number. Steps may `capture` values from the JSON response body via dotted-path expressions (`"capture": { "id": "id" }`); later steps interpolate them into paths/bodies/query/headers through `{name}` templates via `applyStepSubstitutions`.
- **Authentication workflows** — `authentication` (`src/assertions/backend/authentication-assertions.js`) optionally registers (`POST check.register`, default expectation 201), logs in (`POST check.login`, default expectation 200), extracts a token from the response body (default property `"token"`) or a response header, and optionally sends `check.then` with `Authorization: Bearer <token>`. No JWT assumptions are made; tokens are never printed in failure messages. When the login expectation is an error status (e.g. 401), no token is required and the authenticated request is skipped.
- **Static assertions** — `backendProject`, `dependency`, `script`, `fileExists`, `folderExists`, `export`, `module`, and `passwordHash` never spawn a server: they inspect `package.json` (via the engine's `hasScript`/`hasDependency`), the filesystem, or the module (loaded through `inspectModule`, which caches by path and busts its cache with a timestamp query so edited files reload).
- **Express structure** — `route`, `router`, and `middleware` (`src/assertions/backend/express-assertions.js`) parse the app/router files with `parseSource` (`src/assertions/backend/ast.js`, the same never-throw wrapper used by the React AST assertions) and inspect `app.get/post/...`, `express.Router()`, `router.route()`, and `app.use()` registration sites. Reformatting the student code cannot change results.
- **Tear-down** — after the suite, the engine sends `SIGTERM`, waits up to `SHUTDOWN_GRACE_MS` (2s), then `SIGKILL`s the child. All constants live in `src/constants/backend.js`.

## Value Normalization

Before comparison, CSS values are normalized:

- Colors: named, hex, rgb() all converted to lowercase hex
- Font weights: named values (bold, normal) mapped to numeric
- Whitespace trimmed, case lowered
- `!important` removed

## Extending

To add a new assertion type:
1. Create the assertion function in `src/assertions/` (or `src/assertions/css/` for CSS, `src/assertions/javascript/` for JS, `src/assertions/react/` for React, or `src/assertions/backend/` for backend)
2. Register it in `src/assertions/index.js` (or the language-specific index)
3. Add validation in `src/core/validate-requirement.js` if needed
4. Create tests in `tests/`

To add a new language (e.g. a future Python engine):
1. Create the execution environment in a new engine module in `src/core/`
2. Create assertion modules in `src/assertions/<language>/`
3. Register types in `src/constants/assertion-types.js`
4. Add routing in `src/core/execute-requirements.js`
5. Update the runner in `src/core/runner.js` to set up the environment
6. Add validation rules in `src/core/validate-requirement.js`
