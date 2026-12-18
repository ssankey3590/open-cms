# Draft preview & live frontend preview

OpenCMS lets teams preview unpublished drafts on their staging or preview website before publishing, and edit fields directly on the live site from inside the entry editor.

## 1. Configure Site URLs and URL patterns

1. In your project's **Delivery** tab, edit an environment (such as **Staging**) and set its **Site URL**, e.g. `https://staging.example.com`.
2. In the **Content model** tab, open a content type and set its **Preview URL pattern**, e.g. `/articles/{{slug}}` or `/{{$locale}}/posts/{{$id}}`.
   - Supported placeholders: any field path (`{{slug}}`, `{{seo.path}}`) plus `{{$id}}` (entry ID), `{{$uid}}` (content type UID), and `{{$locale}}` (active locale).
3. Once both are configured and the entry's placeholder fields are filled in, the entry editor shows an **Open on site** link and a **Frontend** view toggle (`Form | Document | Frontend`).

## 2. Read drafts with Preview tokens (`/v1/preview`)

In the **Delivery** tab, create a token with **Token type** set to **Preview (drafts)**.

- Preview tokens start with `gpt_` and work **only** on `/v1/preview` (they are rejected on `/v1/delivery`, and `gdt_` delivery tokens are rejected on `/v1/preview`).
- `/v1/preview` mirrors `/v1/delivery` (REST and `POST /v1/preview/graphql`), returning live draft entries (`draft: true`, `workflowStage`, `updatedAt`), resolving draft references with `include`, supporting `?locale=`, and always excluding trashed entries.
- Responses are sent with `Cache-Control: no-store`.

## 3. Connect your website for click-to-edit (Frontend view)

When an editor opens the **Frontend** view, OpenCMS embeds your site at the entry's resolved URL and communicates over `window.postMessage` (origin-checked against the environment's Site URL):

- **Website → OpenCMS**:
  - `{ type: 'opencms:ready' }` — sent when your page loads so OpenCMS pushes the current unsaved draft values.
  - `{ type: 'opencms:select', path: 'hero.title' }` — sent when an editor clicks an element marked with `data-path="hero.title"` to open that field in the editor's side panel.
- **OpenCMS → Website**:
  - `{ type: 'opencms:update', entry: { id, contentType, title, version, locale, fields } }` — pushed on connect and on every live edit.
  - `{ type: 'opencms:highlight', path: 'hero.title' | null }` — pushed when a field is selected or closed in the side panel.
