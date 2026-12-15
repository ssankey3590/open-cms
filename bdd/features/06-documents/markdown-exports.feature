Feature: Markdown exports
  Any entry can also be exported as Markdown, from the default template or a template designed
  in the editor. When the document shows pictures or diagrams, the download is a zip file holding
  the entry's Markdown file and, beside it, a folder of those pictures, which the Markdown links
  to; when it shows none (the template leaves them out, or they're empty), the download is just
  the Markdown file. Values are written as they were typed, with no escape characters added. A
  picture with a caption is written as a figure, so Markdown viewers show the caption under it.

  Background:
    Given a project "Field Guide" with members:
      | name         | role   |
      | Olive Owner  | owner  |
      | Eddie Editor | editor |
    And the project has a content type "Page" with fields:
      | uid     | name    | type      | required | options           |
      | title   | Title   | text      | yes      |                   |
      | summary | Summary | multiline |          |                   |
      | photo   | Photo   | asset     |          | {"kind": "image"} |
      | body    | Body    | rich_text |          |                   |
    And the project has an image asset "harbor.png" of 40 by 30 pixels

  Scenario: An entry without pictures as a single Markdown file
    Given "Eddie Editor" has created a "Page" entry with:
      """
      { "title": "Harbor opens", "summary": "Line one\nLine two" }
      """
    When "Eddie Editor" exports the entry "Harbor opens" as Markdown
    Then the request succeeds with status 202
    And the response contains:
      """
      { "status": "queued", "format": "md", "templateName": "Default" }
      """
    When the job worker runs
    Then the export is done
    And the export is named "Harbor opens - Default.md"
    And the export is a single Markdown file
    And the exported Markdown reads, with "⏎" marking each line break:
      """
      # Harbor opens

      *Page*

      ## Summary

      Line one⏎
      Line two

      ## Photo

      —

      ## Body

      —
      """

  Scenario: Downloading a Markdown export without pictures
    Given "Eddie Editor" has created a "Page" entry with:
      """
      { "title": "Harbor opens" }
      """
    And "Eddie Editor" has exported the entry "Harbor opens" as Markdown
    When "Eddie Editor" downloads the export
    Then the request succeeds
    And the response has the header "Content-Type" containing "text/markdown"
    And the response has the header "Content-Disposition" containing "attachment; filename=\"Harbor opens - Default.md\""

  Scenario: Downloading a Markdown export with pictures
    Given "Eddie Editor" has created a "Page" entry with:
      """
      { "title": "Harbor opens", "photo": "{var:harbor.png}" }
      """
    And "Eddie Editor" has exported the entry "Harbor opens" as Markdown
    When "Eddie Editor" downloads the export
    Then the request succeeds
    And the response has the header "Content-Type" containing "application/zip"
    And the response has the header "Content-Disposition" containing "attachment; filename=\"Harbor opens - Default.zip\""

  Scenario: A template that leaves the pictures out makes a single Markdown file
    Given the project has a document template "Text only" for "Page" with layout:
      """
      [{ "type": "heading", "level": 1, "text": "{{title}}" }, { "type": "text", "text": "{{summary}}" }]
      """
    And "Eddie Editor" has created a "Page" entry with:
      """
      {
        "title": "Harbor opens",
        "summary": "Open daily",
        "photo": "{var:harbor.png}",
        "body": { "type": "doc", "content": [
          { "type": "image", "attrs": { "assetId": "{var:harbor.png}", "alt": "The pier at dawn" } }
        ] }
      }
      """
    When "Eddie Editor" exports the entry "Harbor opens" as Markdown with the template "Text only"
    And the job worker runs
    Then the export is named "Harbor opens - Text only.md"
    And the export is a single Markdown file
    And the exported Markdown reads:
      """
      # Harbor opens

      Open daily
      """
    When "Eddie Editor" exports the entry "Harbor opens" as Markdown
    And the job worker runs
    Then the export is named "Harbor opens - Default.zip"

  Scenario: Pictures and diagrams are saved in the images folder, each once
    Given "Eddie Editor" has created a "Page" entry with:
      """
      {
        "title": "Harbor opens",
        "photo": "{var:harbor.png}",
        "body": { "type": "doc", "content": [
          { "type": "paragraph", "content": [{ "type": "text", "text": "The new pier:" }] },
          { "type": "image", "attrs": { "assetId": "{var:harbor.png}", "alt": "The pier at dawn" } },
          { "type": "diagram", "attrs": { "xml": "<mxGraphModel><root><mxCell id=\"0\"/></root></mxGraphModel>" } }
        ] }
      }
      """
    When "Eddie Editor" exports the entry "Harbor opens" as Markdown
    And the job worker runs
    Then the export is named "Harbor opens - Default.zip"
    And the exported zip holds the files:
      | Harbor opens.md                   |
      | Harbor opens_images/diagram-1.png |
      | Harbor opens_images/image-1.png   |
    And the exported Markdown shows:
      """
      ## Photo

      ![harbor](Harbor%20opens_images/image-1.png)

      ## Body

      The new pier:

      ![The pier at dawn](Harbor%20opens_images/image-1.png)

      ![Diagram](Harbor%20opens_images/diagram-1.png)
      """
    And the exported zip's "Harbor opens_images/image-1.png" is a PNG of 40 by 30 pixels
    And the exported zip's "Harbor opens_images/diagram-1.png" is a PNG of 240 by 160 pixels

  Scenario: Pictures and diagrams with a caption are written as figures
    Given the project has a content type "Process" with fields:
      | uid   | name  | type    | required |
      | title | Title | text    | yes      |
      | flow  | Flow  | diagram |          |
    And "Eddie Editor" has created a "Process" entry with:
      """
      { "title": "Boarding", "flow": { "xml": "<mxGraphModel><root><mxCell id=\"0\"/></root></mxGraphModel>", "caption": "How boarding works" } }
      """
    And "Eddie Editor" has created a "Page" entry with:
      """
      {
        "title": "Harbor opens",
        "photo": { "assetId": "{var:harbor.png}", "caption": "The new pier" },
        "body": { "type": "doc", "content": [
          { "type": "image", "attrs": { "assetId": "{var:harbor.png}", "alt": "The pier at dawn", "caption": "At dawn" } },
          { "type": "image", "attrs": { "assetId": "{var:harbor.png}", "alt": "Again" } }
        ] }
      }
      """
    When "Eddie Editor" exports the entry "Harbor opens" as Markdown
    And the job worker runs
    Then the exported Markdown shows:
      """
      ## Photo

      <figure>

      ![harbor](Harbor%20opens_images/image-1.png)

      <figcaption>The new pier</figcaption>
      </figure>

      ## Body

      <figure>

      ![The pier at dawn](Harbor%20opens_images/image-1.png)

      <figcaption>At dawn</figcaption>
      </figure>

      ![Again](Harbor%20opens_images/image-1.png)
      """
    When "Eddie Editor" exports the entry "Boarding" as Markdown
    And the job worker runs
    Then the exported Markdown shows:
      """
      ## Flow

      <figure>

      ![Diagram](Boarding_images/diagram-1.png)

      <figcaption>How boarding works</figcaption>
      </figure>
      """

  Scenario: A caption with <, > or & stays text in the figure
    Given "Eddie Editor" has created a "Page" entry with:
      """
      { "title": "Harbor opens", "photo": { "assetId": "{var:harbor.png}", "caption": "Fish & <chips> at the pier" } }
      """
    When "Eddie Editor" exports the entry "Harbor opens" as Markdown
    And the job worker runs
    Then the exported Markdown shows:
      """
      <figcaption>Fish &amp; &lt;chips&gt; at the pier</figcaption>
      """

  Scenario: A template's caption makes a figure too
    Given the project has a document template "Poster" for "Page" with layout:
      """
      [{ "type": "image", "path": "photo", "caption": "Front of {{title}}" }]
      """
    And "Eddie Editor" has created a "Page" entry with:
      """
      { "title": "Harbor opens", "photo": "{var:harbor.png}" }
      """
    When "Eddie Editor" exports the entry "Harbor opens" as Markdown with the template "Poster"
    And the job worker runs
    Then the exported Markdown reads:
      """
      <figure>

      ![harbor](Harbor%20opens_images/image-1.png)

      <figcaption>Front of Harbor opens</figcaption>
      </figure>
      """

  Scenario: Rich text keeps its formatting
    Given "Eddie Editor" has created a "Page" entry with:
      """
      {
        "title": "Harbor opens",
        "body": { "type": "doc", "content": [
          { "type": "heading", "attrs": { "level": 2 }, "content": [{ "type": "text", "text": "Opening times" }] },
          { "type": "paragraph", "content": [
            { "type": "text", "text": "We open " },
            { "type": "text", "text": "Monday", "marks": [{ "type": "bold" }] },
            { "type": "text", "text": " at the " },
            { "type": "text", "text": "harbor", "marks": [{ "type": "link", "attrs": { "href": "https://example.com/harbor" } }] },
            { "type": "text", "text": "." }
          ] },
          { "type": "bulletList", "content": [
            { "type": "listItem", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "Boats" }] }] },
            { "type": "listItem", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "Ferries", "marks": [{ "type": "italic" }] }] }] }
          ] },
          { "type": "orderedList", "attrs": { "start": 1 }, "content": [
            { "type": "listItem", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "Book" }] }] },
            { "type": "listItem", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "Sail" }] }] }
          ] },
          { "type": "blockquote", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "Finally." }] }] }
        ] }
      }
      """
    When "Eddie Editor" exports the entry "Harbor opens" as Markdown
    And the job worker runs
    Then the exported Markdown shows:
      """
      ## Body

      ## Opening times

      We open **Monday** at the [harbor](https://example.com/harbor).

      - Boats
      - *Ferries*

      1. Book
      2. Sail

      > Finally.
      """

  Scenario: Values are written as they were typed, with no escape characters
    Given "Eddie Editor" has created a "Page" entry with:
      """
      { "title": "Launch this process_name_type.c <b>today</b>", "summary": "# Not a heading\n1. Not a list\n[a link](https://example.com)" }
      """
    When "Eddie Editor" exports the entry "Launch this process_name_type.c <b>today</b>" as Markdown
    And the job worker runs
    Then the export is named "Launch this process_name_type.c _b_today_b_ - Default.md"
    And the exported Markdown shows:
      """
      # Launch this process_name_type.c <b>today</b>
      """
    And the exported Markdown shows, with "⏎" marking each line break:
      """
      # Not a heading⏎
      1. Not a list⏎
      [a link](https://example.com)
      """

  Scenario: Paragraphs and line breaks in multi-line text are written without backslashes
    Given "Eddie Editor" has created a "Page" entry with:
      """
      { "title": "Harbor opens", "summary": "Paragraph one.\n\nParagraph two.\nWith a second line." }
      """
    When "Eddie Editor" exports the entry "Harbor opens" as Markdown
    And the job worker runs
    Then the exported Markdown shows, with "⏎" marking each line break:
      """
      ## Summary

      Paragraph one.

      Paragraph two.⏎
      With a second line.
      """
    And the exported Markdown has no backslashes

  Scenario: Line breaks in a Markdown field are written without backslashes
    Given the project has a content type "Brief" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "notes", "displayName": "Notes", "type": "multiline", "options": { "markdown": true } }
      ]
      """
    And "Eddie Editor" has created a "Brief" entry with:
      """
      { "title": "Kickoff", "notes": "First line with `code`.\nSecond line of it.\n\n| Day | Plan |\n| --- | --- |\n| Mon | Tea |" }
      """
    When "Eddie Editor" exports the entry "Kickoff" as Markdown
    And the job worker runs
    Then the exported Markdown shows, with "⏎" marking each line break:
      """
      First line with `code`.⏎
      Second line of it.
      """
    And the exported Markdown has no backslashes

  Scenario: A backslash before a "|" in a table cell stays in the cell's text
    Given the project has a content type "Tips" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "commands", "displayName": "Commands", "type": "table" }
      ]
      """
    And "Eddie Editor" has created a "Tips" entry with:
      """
      { "title": "Search tips", "commands": { "header": ["Command"], "rows": [["grep 'cat\\|dog'"]] } }
      """
    When "Eddie Editor" exports the entry "Search tips" as Markdown
    And the job worker runs
    Then the exported Markdown shows:
      """
      | grep 'cat\\\|dog' |
      """

  Scenario: A designed template's lists, tables and blocks for Markdown only
    Given the project has a content type "Plan" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "steps", "displayName": "Steps", "type": "text", "multiple": true },
        { "uid": "budget", "displayName": "Budget", "type": "table" },
        { "uid": "state", "displayName": "State", "type": "text" }
      ]
      """
    And the project has a document template "Sheet" for "Plan" with layout:
      """
      [
        { "type": "heading", "level": 1, "text": "{{title}}" },
        { "type": "text", "text": "Printed only", "only": "pdf" },
        { "type": "text", "text": "In Markdown only", "only": "md" },
        { "type": "list", "path": "steps", "ordered": true },
        { "type": "tableField", "path": "budget" },
        { "type": "table", "labelColumn": true, "columns": [{ "header": "Name", "text": "" }, { "header": "Value", "text": "" }], "rows": [["State", "{{state}}"]] }
      ]
      """
    And "Eddie Editor" has created a "Plan" entry with:
      """
      { "title": "Q3 plan", "steps": ["Hire", "Build"], "budget": { "header": ["Item", "Cost"], "rows": [["Boats", "1200"], ["Fuel", ""]] }, "state": "Draft | final" }
      """
    When "Eddie Editor" exports the entry "Q3 plan" as Markdown with the template "Sheet"
    And the job worker runs
    Then the export is named "Q3 plan - Sheet.md"
    And the exported Markdown reads:
      """
      # Q3 plan

      In Markdown only

      1. Hire
      2. Build

      | Item | Cost |
      | --- | --- |
      | Boats | 1200 |
      | Fuel |  |

      |  |  |
      | --- | --- |
      | **State** | Draft \| final |
      """

  Scenario: Exporting as Markdown in another language
    Given the project has the languages:
      | code  | name    |
      | en-us | English |
      | fr-fr | French  |
    And the project has a content type "Notice" with fields:
      | uid   | name  | type | required | localized |
      | title | Title | text | yes      | yes       |
    And "Eddie Editor" has created a "Notice" entry with:
      """
      { "title": "Harbor opens" }
      """
    And the entry "Harbor opens" is translated into "fr-fr" with:
      """
      { "title": "Le port ouvre" }
      """
    When "Eddie Editor" exports the entry "Harbor opens" as Markdown in "fr-fr"
    And the job worker runs
    Then the export is named "Harbor opens (fr-fr) - Default.md"
    And the export is a single Markdown file
    And the exported Markdown shows:
      """
      # Le port ouvre
      """
