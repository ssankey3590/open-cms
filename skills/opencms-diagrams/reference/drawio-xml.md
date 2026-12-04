# draw.io XML for OpenCMS diagrams

A diagram field holds what a `.drawio` file holds: an `<mxfile>` with one `<diagram>` page whose
`<mxGraphModel>` lists the shapes (vertices) and lines (edges). Write it **uncompressed**, as below:
the server renders it with draw.io itself, and people can open it in the draw.io editor afterwards.

## The skeleton

```xml
<mxfile>
  <diagram id="flow" name="Page-1">
    <mxGraphModel dx="0" dy="0" grid="1" gridSize="10" page="0">
      <root>
        <mxCell id="0"/>
        <mxCell id="1" parent="0"/>
        <!-- shapes and lines go here, all with parent="1" -->
      </root>
    </mxGraphModel>
  </diagram>
</mxfile>
```

- Cells `0` and `1` are always there; every other cell has `parent="1"` (or a container's id).
- Every `id` is unique. Short readable ids (`start`, `check`, `e1`) make edits easier.
- Escape `&`, `<`, `>` and `"` inside attribute values (`&amp;`, `&lt;`, `&gt;`, `&quot;`).

## Shapes (vertices)

```xml
<mxCell id="review" value="Review the request" style="rounded=1;whiteSpace=wrap;html=1;" vertex="1" parent="1">
  <mxGeometry x="40" y="160" width="160" height="60" as="geometry"/>
</mxCell>
```

`x`, `y` are the top left corner in pixels (y grows downwards); `width`, `height` the size.
`whiteSpace=wrap;html=1;` wraps long labels inside the shape: keep both on every shape. For a line
break in a label use `&lt;br&gt;` (it's HTML, escaped in the attribute).

Flowchart shapes (standard ISO 5807 meanings):

| Meaning | style | Size |
|---|---|---|
| Start / end (terminator) | `ellipse;whiteSpace=wrap;html=1;` or `rounded=1;arcSize=50;whiteSpace=wrap;html=1;` | 140 × 50 |
| Step / process | `rounded=1;whiteSpace=wrap;html=1;` | 160 × 60 |
| Decision (yes/no question) | `rhombus;whiteSpace=wrap;html=1;` | 160 × 90 |
| Input / output (data) | `shape=parallelogram;perimeter=parallelogramPerimeter;whiteSpace=wrap;html=1;fixedSize=1;` | 160 × 60 |
| Document | `shape=document;whiteSpace=wrap;html=1;boundedLbl=1;` | 160 × 70 |
| Subprocess (defined elsewhere) | `shape=process;whiteSpace=wrap;html=1;backgroundOutline=1;` | 160 × 60 |
| Database / system of record | `shape=cylinder3;whiteSpace=wrap;html=1;boundedLbl=1;backgroundOutline=1;size=12;` | 120 × 80 |
| Person / actor | `shape=umlActor;verticalLabelPosition=bottom;verticalAlign=top;html=1;outlineConnect=0;` | 30 × 60 |
| Note / comment | `shape=note;whiteSpace=wrap;html=1;size=14;` | 160 × 60 |
| Plain text | `text;html=1;align=center;verticalAlign=middle;` | as needed |

Colors: add `fillColor` and `strokeColor` to a shape's style. These are draw.io's own palette and
print well in Word and PDF:

| Use | fillColor | strokeColor |
|---|---|---|
| Neutral steps | `#dae8fc` | `#6c8ebf` |
| Start / success | `#d5e8d4` | `#82b366` |
| Decisions, waiting | `#fff2cc` | `#d6b656` |
| End / failure / rejection | `#f8cecc` | `#b85450` |
| Systems, background | `#f5f5f5` | `#666666` |

Use color to carry meaning (one color per kind of thing), not decoration. Text stays black.

## Lines (edges)

```xml
<mxCell id="e3" value="Yes" style="edgeStyle=orthogonalEdgeStyle;rounded=0;html=1;endArrow=block;" edge="1" parent="1" source="check" target="approve">
  <mxGeometry relative="1" as="geometry"/>
</mxCell>
```

- `source` and `target` are shape ids; draw.io routes the line itself. `edgeStyle=orthogonalEdgeStyle`
  gives right-angled lines, which read best in flowcharts.
- `value` labels the line: always label a decision's branches (`Yes` / `No`, or the conditions).
- To leave or enter a shape on a given side, add `exitX`/`exitY` and `entryX`/`entryY` (0 to 1 across
  and down the shape): `exitX=1;exitY=0.5;` is the middle of the right side, `entryX=0.5;entryY=0;`
  the middle of the top. Use them for a decision's side branch, and for lines that loop back up.
- Dashed lines (optional or information flow): add `dashed=1;`.

## Containers: lanes and groups

A swimlane shows who does what (cross-functional flows). Shapes inside it have `parent` set to the
lane's id, and their `x`, `y` are relative to the lane's top left corner:

```xml
<mxCell id="lane_hr" value="HR" style="swimlane;horizontal=0;startSize=30;html=1;" vertex="1" parent="1">
  <mxGeometry x="0" y="0" width="900" height="140" as="geometry"/>
</mxCell>
<mxCell id="offer" value="Send the offer" style="rounded=1;whiteSpace=wrap;html=1;" vertex="1" parent="lane_hr">
  <mxGeometry x="60" y="40" width="160" height="60" as="geometry"/>
</mxCell>
```

Stack lanes below each other (`y` = 0, 140, 280 …), all the same width. Lines may cross lanes.
For a labeled box around related shapes use `style="swimlane;startSize=26;html=1;"` (not
horizontal) the same way.

## Laying it out

draw.io doesn't move shapes: the coordinates you write are the picture. Lay it out on a grid:

- **One main direction**, top to bottom for processes (left to right when the steps are few and
  wide). Put the main path ("happy path") in one straight column; branches go to the side.
- **Columns** every 220 px (`x` = 40, 260, 480 …), **rows** every 110 px (`y` = 40, 150, 260 …).
  Center shapes of different widths on their column: `x = column + (160 - width) / 2`.
- Leave at least 40 px between shapes, so line labels have room.
- Loops back to an earlier step go round the side (`exitX=0` on the left, `entryX=0` on the left of
  the target), not through other shapes.
- Keep it under about 20 shapes. Split a bigger process into an overview with **subprocess** shapes
  and a diagram for each subprocess (separate diagram fields, or a group with multiple items).
- Labels: short verb phrases for steps ("Check the invoice"), questions for decisions ("Amount over
  $5,000?"), nouns for documents and systems. Use the document's own words.

The picture is 2× the coordinates in pixels, and Word fits wide pictures to the page (about 6
inches), so a diagram wider than about 900 px gets small text: prefer tall to wide.

## A complete example

Expense approval: submitted, checked, approved by a manager or by finance above a limit, paid or
returned.

```xml
<mxfile>
  <diagram id="expenses" name="Expense approval">
    <mxGraphModel grid="1" gridSize="10" page="0">
      <root>
        <mxCell id="0"/>
        <mxCell id="1" parent="0"/>
        <mxCell id="start" value="Expense claim submitted" style="ellipse;whiteSpace=wrap;html=1;fillColor=#d5e8d4;strokeColor=#82b366;" vertex="1" parent="1">
          <mxGeometry x="50" y="40" width="140" height="50" as="geometry"/>
        </mxCell>
        <mxCell id="receipts" value="Check the receipts" style="rounded=1;whiteSpace=wrap;html=1;fillColor=#dae8fc;strokeColor=#6c8ebf;" vertex="1" parent="1">
          <mxGeometry x="40" y="150" width="160" height="60" as="geometry"/>
        </mxCell>
        <mxCell id="complete" value="Receipts complete?" style="rhombus;whiteSpace=wrap;html=1;fillColor=#fff2cc;strokeColor=#d6b656;" vertex="1" parent="1">
          <mxGeometry x="40" y="260" width="160" height="90" as="geometry"/>
        </mxCell>
        <mxCell id="returned" value="Return to the employee" style="rounded=1;whiteSpace=wrap;html=1;fillColor=#f8cecc;strokeColor=#b85450;" vertex="1" parent="1">
          <mxGeometry x="260" y="275" width="160" height="60" as="geometry"/>
        </mxCell>
        <mxCell id="limit" value="Over $5,000?" style="rhombus;whiteSpace=wrap;html=1;fillColor=#fff2cc;strokeColor=#d6b656;" vertex="1" parent="1">
          <mxGeometry x="40" y="400" width="160" height="90" as="geometry"/>
        </mxCell>
        <mxCell id="manager" value="Manager approves" style="rounded=1;whiteSpace=wrap;html=1;fillColor=#dae8fc;strokeColor=#6c8ebf;" vertex="1" parent="1">
          <mxGeometry x="40" y="540" width="160" height="60" as="geometry"/>
        </mxCell>
        <mxCell id="finance" value="Finance approves" style="rounded=1;whiteSpace=wrap;html=1;fillColor=#dae8fc;strokeColor=#6c8ebf;" vertex="1" parent="1">
          <mxGeometry x="260" y="415" width="160" height="60" as="geometry"/>
        </mxCell>
        <mxCell id="paid" value="Paid with the next payroll" style="ellipse;whiteSpace=wrap;html=1;fillColor=#d5e8d4;strokeColor=#82b366;" vertex="1" parent="1">
          <mxGeometry x="50" y="660" width="140" height="50" as="geometry"/>
        </mxCell>
        <mxCell id="e1" style="edgeStyle=orthogonalEdgeStyle;rounded=0;html=1;endArrow=block;" edge="1" parent="1" source="start" target="receipts">
          <mxGeometry relative="1" as="geometry"/>
        </mxCell>
        <mxCell id="e2" style="edgeStyle=orthogonalEdgeStyle;rounded=0;html=1;endArrow=block;" edge="1" parent="1" source="receipts" target="complete">
          <mxGeometry relative="1" as="geometry"/>
        </mxCell>
        <mxCell id="e3" value="No" style="edgeStyle=orthogonalEdgeStyle;rounded=0;html=1;endArrow=block;exitX=1;exitY=0.5;entryX=0;entryY=0.5;" edge="1" parent="1" source="complete" target="returned">
          <mxGeometry relative="1" as="geometry"/>
        </mxCell>
        <mxCell id="e4" value="Yes" style="edgeStyle=orthogonalEdgeStyle;rounded=0;html=1;endArrow=block;" edge="1" parent="1" source="complete" target="limit">
          <mxGeometry relative="1" as="geometry"/>
        </mxCell>
        <mxCell id="e5" value="No" style="edgeStyle=orthogonalEdgeStyle;rounded=0;html=1;endArrow=block;" edge="1" parent="1" source="limit" target="manager">
          <mxGeometry relative="1" as="geometry"/>
        </mxCell>
        <mxCell id="e6" value="Yes" style="edgeStyle=orthogonalEdgeStyle;rounded=0;html=1;endArrow=block;exitX=1;exitY=0.5;entryX=0;entryY=0.5;" edge="1" parent="1" source="limit" target="finance">
          <mxGeometry relative="1" as="geometry"/>
        </mxCell>
        <mxCell id="e7" style="edgeStyle=orthogonalEdgeStyle;rounded=0;html=1;endArrow=block;" edge="1" parent="1" source="manager" target="paid">
          <mxGeometry relative="1" as="geometry"/>
        </mxCell>
        <mxCell id="e8" style="edgeStyle=orthogonalEdgeStyle;rounded=0;html=1;endArrow=block;exitX=0.5;exitY=1;entryX=1;entryY=0.5;" edge="1" parent="1" source="finance" target="paid">
          <mxGeometry relative="1" as="geometry"/>
        </mxCell>
      </root>
    </mxGraphModel>
  </diagram>
</mxfile>
```

## Changing an existing diagram

Read the entry (`G entry`), take the field's `xml` and edit it: keep the ids of shapes you keep, so
people's own edits (colors, positions) survive. If the XML is compressed (the `<diagram>` holds a
block of base64 text instead of `<mxGraphModel>`), it was saved by an older draw.io: draw a new
diagram rather than editing it, and say so.
