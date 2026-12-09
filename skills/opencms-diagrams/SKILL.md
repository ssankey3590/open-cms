---
name: opencms-diagrams
description: Draw flowcharts and other diagrams (process flows, decision trees, approval workflows, swimlanes, system or org overviews) as draw.io XML and put them in OpenCMS diagram fields or rich text, so they show in entries, exported Word / PDF documents and the Delivery API. Use when the user asks for a flowchart or diagram in a OpenCMS document, and whenever a document you're writing, importing or editing describes steps, decisions, a workflow, hand-offs between people or systems, or a structure that a diagram would make clearer.
---

# Diagrams for OpenCMS

OpenCMS has a **Diagram (draw.io)** field type. Its value is a draw.io diagram (the XML a
`.drawio` file holds); the server draws it with draw.io itself, documents print the picture, and
editors can open it in the draw.io editor built into the app. This skill writes that XML from what
a document says and puts it in the field. Uses the **opencms** skill's `opencms.py` (install both
skills together, or use the packaged copy in `scripts/`; set up the token there first). Below, `G`
stands for `python3 ../opencms/scripts/opencms.py` (or `python3 scripts/opencms.py` where this
skill was packaged with its own copy). With the MCP server, the tools `opencms_render_diagram`,
`opencms_import_diagram` and `opencms_export_diagram` do the same as the commands.

**[reference/drawio-xml.md](reference/drawio-xml.md) explains the XML**: shapes and their styles,
lines, swimlanes, layout, and a complete example. Read it before writing a diagram.

## When to offer a diagram

Offer one (briefly, and draw it when the user agrees or has asked for diagrams in general) when the
content has:

- **steps in order with decisions**: a procedure, an approval or onboarding process, a support or
  incident flow → a flowchart;
- **people or teams handing work to each other** → a flowchart with a swimlane per role;
- **parts and how they connect**: systems and their data flows, an org structure → boxes and lines.

Don't offer one for a short list without decisions, or where the document already has the diagram.
A diagram **only shows what the text says**: same steps, same names, no invented steps or
conditions. If the text is unclear about a branch, ask rather than guess.

## 1. Find (or add) the diagram field

`G content-type "<project>" <uid>` shows the schema. A diagram field looks like

```json
{ "uid": "process_flow", "displayName": "Process flow", "type": "diagram", "helpText": "How a request moves from submission to approval" }
```

It holds one diagram (no `multiple`); for several, put it in a group with `multiple: true`
(`{ "uid": "flows", "type": "group", "multiple": true, "fields": [{ "uid": "title", … }, { "uid": "diagram", "type": "diagram", … }] }`).

**Rich text fields hold diagrams too**, between their paragraphs: a node
`{ "type": "diagram", "attrs": { "xml": "<mxfile>…</mxfile>" } }` (at most 20 per field), which
prints wherever the template prints the field. When the diagram belongs inside a text (a page of
a flexible document, a body field), put it there instead of adding a diagram field:
`G import-diagram "<project>" <entry id> body flow.drawio` adds it at the end of the text, and
`--replace N` replaces the text's diagram number N (1 is the first). To put it elsewhere in the
text, edit the rich text JSON yourself (`G entry`, then save the field with the node where it
belongs; only `xml` matters). `G export-diagram … body --number N` saves one as a file. The MCP
tools take `replace` and `number` the same way.

A diagram can have a **caption**, printed under its picture: `--caption "How boarding works"` on
`import-diagram` (a replaced diagram keeps its own otherwise), or `G set-caption "<project>" <entry
id> process_flow "How boarding works"` later (in rich text, `--number N` counts its images and
diagrams). In the value it's `"caption"` beside `"xml"`.

If there's no diagram field for this, propose one (show the user the field and where it goes), then
`G update-content-type "<project>" <uid> '{"schema": [...]}'` with it added. Adding an optional
field isn't a breaking change. Place it in the form step where it belongs (`formLayout`).

How documents print it:

- The generated default template prints every diagram field under its heading.
- A block template needs an **Image or diagram** block: `{ "type": "image", "path": "process_flow", "caption": "Figure 1: Approval process" }`
  (`width` 10–100 % of the text width).
- A Word template prints it where `{{process_flow}}` stands, best on a line of its own.

Check the entry's templates (`G templates "<project>" --content-type <uid>`) and add the block or
placeholder where a template that should show the diagram doesn't (ask before changing a template).

## 2. Write the diagram

Write the XML to a file such as `process-flow.drawio`, following the reference: uncompressed
`<mxfile>`, unique ids, a grid layout with one main direction, labeled decision branches, the
document's own wording.

## 3. Look at it before using it

```bash
G render-diagram "<project>" process-flow.drawio --out process-flow.png
```

The server draws it exactly as documents will print it (and refuses XML draw.io can't read). **Open
the PNG and check it**: no shapes on top of each other, no lines through shapes, labels not cut off,
readable when printed about 6 inches wide. Fix the coordinates and render again until it's clean.

## 4. Put it in the entry

```bash
G import-diagram "<project>" <entry id> process_flow process-flow.drawio --out process-flow.png
```

This saves the entry (as a draft edit, like any save) and prints the render's size. Inside a group,
name the field `group.uid`. For a new entry, the value can go in `create-entry`'s fields as
`{"process_flow": {"xml": "<mxfile>…</mxfile>"}}` (as JSON, so the XML's quotes are escaped):
the file command is simpler.

Then tell the user what you drew and that they can change it in the entry (**Edit diagram** opens
the draw.io editor). If they export the document (`G export`, or the **opencms-word-export** skill),
the diagram is in it.

## Changing a diagram

`G entry "<project>" <entry id>` returns the field's value `{ "xml": "…", "id": …, "width": …,
"height": … }` (in rich text, a diagram node's `attrs`). Edit the `xml` (keep the ids of shapes you keep, so people's own changes survive),
render it, and import it again. Only `xml` matters when saving: the server works out the rest.

## Saving a diagram as a file

```bash
G export-diagram "<project>" <entry id> process_flow --out ./
```

saves the field's diagram as a `.drawio` file (`"<entry title> - <field name>.drawio"` in a folder;
for rich text, `--number N` picks the diagram and the name ends in `diagram`),
exactly as saved, like the field's **Export .drawio file** button. People open it in draw.io or
diagrams.net; other formats (PNG, SVG, PDF) are draw.io's own **File → Export as**, and the PNG
OpenCMS prints comes from `render-diagram --out`.

## Limits

- At most 1,000,000 characters of XML, and at most 8,000 × 8,000 pixels drawn.
- A diagram draw.io can't draw (broken XML, nothing in it) is refused with a message saying why.
- Diagram fields can't be searched or filtered in the Delivery API; websites get
  `{ "xml", "image": { "url", "width", "height" } }`.
