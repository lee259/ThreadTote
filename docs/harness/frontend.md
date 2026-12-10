# Desktop Frontend Engineering

These rules apply to changed React and TypeScript code in `src/` and to the desktop-facing shape of native commands. The official references explain the underlying techniques. The project-specific boundaries come from [AGENTS.md](../../AGENTS.md) and [DESIGN.md](../../DESIGN.md).

## TT-FE-01 · Give each workflow one owner

- Keep app navigation, global shortcuts, and app-level coordination in the app shell. Place export, restore, and sync workflows in their feature directories. A feature should own its input changes, preview, confirmation, retry, and result transitions.
- Put stateful orchestration in a feature hook or a reducer when transitions need coordination. A view renders the state and exposes actions. Keep pure operations such as filtering, sorting, and formatting in render or a focused pure function. Use a shared module when behavior is genuinely shared between features.
- When a view gains a distinct responsibility, such as selecting items, presenting a preview, or displaying verification results, give it a feature-local component with the inputs and actions it needs. Keep the workflow's state with its existing owner. `pnpm check:frontend` flags production TSX files over 450 lines for review of their responsibilities.
- Review the affected flow end to end. A new restore or sync action should have an identifiable owner for the request and the resulting state. File length alone is insufficient evidence for a refactor.

Sources: [React, Thinking in React](https://react.dev/learn/thinking-in-react), [Custom Hooks](https://react.dev/learn/reusing-logic-with-custom-hooks), [Extracting State Logic into a Reducer](https://react.dev/learn/extracting-state-logic-into-a-reducer).

## TT-FE-02 · Represent valid states and bind results to their inputs

- Model mutually exclusive phases with a discriminated union when a feature gains or changes a multi-step flow. Keep the input, approved plan, and result close to the phase that owns them. Compute derived counts, filtered lists, and enabled states from their inputs. Keep independently editable values independent.
- Invalidate the affected preview when a plan-defining input changes. A late response may update the UI only if it still belongs to the active request and inputs. Confirmation requires the active preview's plan ID. Keep write results visible when later verification fails and report the verification failure separately.
- Review by tracing the preview for input A, switching to input B, and resolving A last. Input B must remain active and A's plan must be unavailable for confirmation.

Sources: [React, Choosing the State Structure](https://react.dev/learn/choosing-the-state-structure), [TypeScript, Narrowing](https://www.typescriptlang.org/docs/handbook/2/narrowing.html).

## TT-FE-03 · Keep effects for external synchronization

- Keep render and reducers pure. Start user-triggered native commands in event handlers or feature actions. Use effects for external synchronization such as native listeners, timers, and focus management. Clean up subscriptions and timers, including listeners that finish registering after the component unmounts.
- Include reactive dependencies or restructure the effect so that the dependency is unnecessary. Avoid effect chains that copy derived state or turn one click into several independently scheduled state transitions. A change to a subscription should be safe to set up, clean up, and set up again.

Sources: [React, Components and Hooks Must Be Pure](https://react.dev/reference/rules/components-and-hooks-must-be-pure), [You Might Not Need an Effect](https://react.dev/learn/you-might-not-need-an-effect), [useEffect](https://react.dev/reference/react/useEffect), [Hooks lint rules](https://react.dev/reference/eslint-plugin-react-hooks).

## TT-FE-04 · Keep the native interface typed

- Route application calls to Tauri commands, events, and dialogs through `src/tauri/native.ts`. Keep command arguments and result shapes in `src/tauri/protocol.ts`. Review a contract change against its native implementation and the affected UI together.
- Preserve strict TypeScript. Narrow unknown errors and uncertain payloads before use. Type assertions and `invoke<T>()` provide compile-time types, so check the expected fields at runtime when a caller cannot rely on the payload shape. Handle optional fields from older reports explicitly.

Sources: [Tauri, Calling Rust from the Frontend](https://v2.tauri.app/develop/calling-rust/), [Calling the Frontend from Rust](https://v2.tauri.app/develop/calling-frontend/), [TypeScript, strict](https://www.typescriptlang.org/tsconfig/strict.html), [Narrowing](https://www.typescriptlang.org/docs/handbook/2/narrowing.html).

## TT-FE-05 · Verify what users see and can do

- Reuse the semantic tokens and components in the desktop design. Use Mantine's documented Styles API and [`src/app.css`](../../src/app.css) normalization so controls match the minimalist hairline desktop aesthetic rather than raw library defaults. Keep accessible names, keyboard focus (`:focus-visible`), blocking reasons for disabled primary actions, and error text available in both supported languages. Keep row actions subtly visible at rest (never `opacity: 0`), avoid negative-margin overlap hacks, and respect `useReducedMotion()` in every `<Modal>`. Check light and dark themes and the 720 × 560 window when changing layout.
- For changed behavior, add or update a focused test in the owning feature. Use Testing Library roles and accessible names and assert what users can see or do. Mock the native adapter for React tests. For affected async flows, exercise stale results, failures, and retry at the point where the behavior diverges.
- Run `pnpm test` and `pnpm build`. For changes to native interaction, record the actual desktop checks performed. A simulated DOM check covers React behavior only.

Sources: [Mantine, Styles API](https://mantine.dev/styles/styles-api/), [Testing Library, Guiding Principles](https://testing-library.com/docs/guiding-principles/), [Queries](https://testing-library.com/docs/queries/about/), [ThreadTote desktop design](../../DESIGN.md).

## TT-FE-06 · Reuse components before building custom UI

- Before adding or replacing UI, check `src/shared/`, the affected workflow, and the related workflows for a component with the same behavior. Reuse it or extend it through its existing API. When multiple workflows need the same file row, progress indicator, stage header, or disclosure, share the component so their interaction and accessibility behavior stay aligned.
- Use Mantine for standard controls and UI primitives whenever they support the required behavior. Adapt their appearance through the Styles API and semantic tokens. Preserve selection, disabled states, keyboard focus, and accessible names. Build a custom equivalent only when the existing project components and Mantine do not support a specific required behavior.
- In review, check each new custom control and duplicated UI pattern against existing project components and Mantine. When there is a suitable component, flag the custom implementation under TT-FE-06. When custom UI is necessary, state the missing behavior in the change summary.
- Use the decorative Lucide components in [the shared icon module](../../src/shared/icons.tsx). Add missing Lucide glyphs there and give icon-only controls a localized accessible name on the control. Import SVG artwork as an asset.
- Define component styles in vanilla-extract `.css.ts` files. Use [shared recipes](../../src/shared/appearance.css.ts) for variants that have the same meaning across workflows and [the theme contract](../../src/shared/theme.css.ts) for semantic colors and desktop breakpoints (no hardcoded hex/rgb colors in `.css.ts`, and no unstyled raw `<details>`). The [frontend check](../../scripts/check-frontend.mjs) rejects CSS Modules, unstyled `<details>`, `opacity: 0` styles, negative vertical margin overlap hacks, hardcoded colors in `.css.ts`, `<Modal>` without `closeButtonProps`/`transitionProps`, `<ActionIcon>` without an accessible name, and restricts shared global stylesheet imports to the app shell.
- Maintain [the ordered list of Mantine base and component styles](../../src/mantine.css) when adding a control. Use refs, semantic attributes, or stable IDs for behavior such as focusing an input from a keyboard shortcut.
- Run `pnpm check:frontend` locally. The Verify workflow enforces the JSX, icon import, and stylesheet import rules.
