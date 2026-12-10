# Design system

Visual theme taken from the Figma community file **"Food Delivery App (Community)"** (user app + chef app screens).
We use its look, not its exact screens: our app has owner/staff/admin screens and (phase 3) a customer menu.

## What we took from the Figma kit

| Kit element | In our app |
| --- | --- |
| Vivid orange `#FF7622` | Primary buttons, active tab, "+" button ring, switches (`--primary`, `--accent-ui`) |
| Navy `#121223` hero with fan-line decoration | Login + password pages (`AuthShell`), admin header, avatar, stepper |
| Cool grey filled inputs `#F0F5FA`, no border | `Input`, `Select`, `Textarea` (`--surface-2`) |
| Small UPPERCASE field labels with letter spacing | `FieldShell` label |
| Yellow selected chip `#FFD27C` | Category filter chips on Menu (`--accent`) |
| Peach `#FFEBE4` icon circles | Upload icon, empty food photo (`--chip`) |
| Chef app "My Food" rows: photo, `#Category` tag, bold name, price | Menu item cards |
| Chef app bottom bar with round "+" in the middle | Owner phone tab bar; "+" = Add item (owner only) |
| "Add New Items" dashed upload boxes | Photo upload in the item editor |
| Eye icon in password field | `PasswordInput` (show/hide) |
| Font **Sen** | `@fontsource/sen` (self-hosted, no Google request) |

## Accessibility changes (on purpose)

The kit puts **white text on #FF7622** — only **2.7:1** contrast, which fails WCAG AA.
Our rule (CLAUDE.md) is AA everywhere, so:

- text on the orange fill is **navy `#181C2E`** (6.3:1) — the orange itself is unchanged
- orange **text** on white uses `--primary-ink` / `--accent-text` `#B5410A` (≥ 4.9:1)
- the kit's light grey text `#A0A5BA` (2.5:1) is replaced by `--muted` `#646982` (5.4:1)
- yellow chips always use `--on-accent` (navy) text, also in dark mode

Every screen is checked by axe in Playwright (phone 360px + desktop, light + dark).

## Rules for new screens (phase 3+)

1. Only use tokens (`bg-primary`, `text-accent-text`, `bg-surface-2` …) — no raw hex in components.
2. Use components from `src/ui` and icons from `src/ui/Icons.tsx` (no emoji as icons).
3. Customer menu should reuse: category chips, food cards (`#Category` tag), navy/orange buttons, rounded 18–28px corners.
4. Tap targets ≥ 44px, body text ≥ 16px.
