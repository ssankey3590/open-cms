Feature: Markdown templates
  A Markdown template is a .md file with the same {{placeholders}} as Word templates. It's
  filled in when an entry is exported, and makes Markdown exports only: a zip with the
  Markdown file and a folder of its pictures, or just the Markdown file when the template fills
  in no pictures. Values are written as text; rich text keeps its
  formatting as Markdown, and image, diagram and rich text pictures become pictures in the
  folder. A line holding only a {{#…}} or {{/…}} tag disappears from the result, so lists and
  tables repeat cleanly.

  Background:
    Given a project "Field Guide" with members:
      | name         | role   |
      | Olive Owner  | owner  |
      | Adam Admin   | admin  |
      | Eddie Editor | editor |
    And the project has a content type "Person" with fields:
      | uid   | name | type | required |
      | title | Name | text | yes      |
    And the project has a content type "Brief" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "notes", "displayName": "Notes", "type": "multiline" },
        { "uid": "price", "displayName": "Price", "type": "number" },
        { "uid": "urgent", "displayName": "Urgent", "type": "boolean" },
        { "uid": "stage", "displayName": "Stage", "type": "select", "options": { "choices": [{ "value": "live", "label": "Live" }, { "value": "old", "label": "Old" }] } },
        { "uid": "tags", "displayName": "Tags", "type": "text", "multiple": true },
        { "uid": "owner", "displayName": "Owner", "type": "reference", "refTo": ["person"] },
        { "uid": "specs", "displayName": "Specs", "type": "group", "fields": [{ "uid": "weight", "displayName": "Weight", "type": "number" }] },
        { "uid": "contacts", "displayName": "Contacts", "type": "group", "multiple": true, "fields": [{ "uid": "email", "displayName": "Email", "type": "text" }] },
        { "uid": "budget", "displayName": "Budget", "type": "table" },
        { "uid": "sections", "displayName": "Sections", "type": "blocks", "blocks": [
          { "uid": "quote", "displayName": "Quote", "type": "group", "fields": [{ "uid": "text", "displayName": "Text", "type": "multiline" }] },
          { "uid": "note", "displayName": "Note", "type": "group", "fields": [{ "uid": "text", "displayName": "Text", "type": "text" }] }
        ] }
      ]
      """
    And "Eddie Editor" has created a "Person" entry titled "Ann"
    And "Eddie Editor" has created a "Brief" entry with:
      """
      {
        "title": "Roof", "notes": "Line one\nLine two", "price": 1200, "urgent": true, "stage": "live", "tags": ["*a*", "<b>"],
        "owner": "{entry:Ann}", "specs": { "weight": 3 }, "contacts": [{ "email": "x@example.com" }, { "email": "z@example.com" }],
        "budget": { "header": ["Item", "Cost"], "rows": [["Tiles", "900"], ["Labor | days", "300"]] },
        "sections": [{ "_block": "quote", "text": "Q1" }, { "_block": "note", "text": "N1" }]
      }
      """

  Scenario: Uploading a Markdown template
    Given a Markdown file "Brief.md" with:
      """
      # {{title}}

      Price: {{price}}
      """
    When "Adam Admin" adds the Markdown template "Markdown brief" for "Brief" from "Brief.md"
    Then the request succeeds with status 201
    And the response contains:
      """
      { "name": "Markdown brief", "kind": "markdown", "contentTypeUid": "brief", "file": { "filename": "Brief.md" }, "placeholders": 2, "version": 1, "layout": [] }
      """
    And the template has no warnings
    When "Eddie Editor" lists the document templates for "Brief"
    Then the response contains:
      """
      [{ "name": "Markdown brief", "kind": "markdown" }]
      """

  Scenario: Only people who manage templates can upload one
    Given a Markdown file "Brief.md" with:
      """
      # {{title}}
      """
    When "Eddie Editor" adds the Markdown template "Markdown brief" for "Brief" from "Brief.md"
    Then the request is refused with status 403

  Scenario: Placeholders, loops and conditions are filled in
    Given a Markdown file "Brief.md" with:
      """
      # {{$title}}

      **Price:** {{price}} · **Urgent:** {{urgent}} · **Stage:** {{stage}} · **Owner:** {{owner}} · **Weight:** {{specs.weight}}

      {{#urgent}}URGENT{{/urgent}}{{^urgent}}not urgent{{/urgent}} {{#stage=Live}}is live{{/stage=Live}}

      {{notes}}

      ## Contacts

      {{#contacts}}
      - {{email}} for {{title}}
      {{/contacts}}

      {{#sections}}
      {{#$block=quote}}
      > {{text}}

      {{/$block=quote}}
      {{#$block=note}}
      Note: {{text}}

      {{/$block=note}}
      {{/sections}}
      """
    And the project has the Markdown template "Markdown brief" for "Brief" from "Brief.md"
    When "Eddie Editor" exports the entry "Roof" as Markdown with the template "Markdown brief"
    And the job worker runs
    Then the export is named "Roof - Markdown brief.md"
    And the export is a single Markdown file
    And the exported Markdown reads, with "⏎" marking each line break:
      """
      # Roof

      **Price:** 1200 · **Urgent:** Yes · **Stage:** Live · **Owner:** Ann · **Weight:** 3

      URGENT is live

      Line one⏎
      Line two

      ## Contacts

      - x@example.com for Roof
      - z@example.com for Roof

      > Q1

      Note: N1
      """

  Scenario: Values are written as they were typed, with no escape characters
    Given a Markdown file "Brief.md" with:
      """
      Tags: {{tags}}
      {{#tags}}
      - {{.}}
      {{/tags}}
      """
    And the project has the Markdown template "Markdown brief" for "Brief" from "Brief.md"
    When "Eddie Editor" exports the entry "Roof" as Markdown with the template "Markdown brief"
    And the job worker runs
    Then the exported Markdown reads:
      """
      Tags: *a*, <b>
      - *a*
      - <b>
      """

  Scenario: A table field fills a Markdown table, a row per row
    Given a Markdown file "Brief.md" with:
      """
      |{{#budget.header}} {{.}} |{{/budget.header}}
      |{{#budget.header}} --- |{{/budget.header}}
      {{#budget.rows}}
      | {{c1}} | {{c2}} |
      {{/budget.rows}}
      """
    And the project has the Markdown template "Markdown brief" for "Brief" from "Brief.md"
    When "Eddie Editor" exports the entry "Roof" as Markdown with the template "Markdown brief"
    And the job worker runs
    Then the exported Markdown reads:
      """
      | Item | Cost |
      | --- | --- |
      | Tiles | 900 |
      | Labor \| days | 300 |
      """

  Scenario: Rich text keeps its formatting, and pictures and diagrams go in the images folder
    Given the project has an image asset "harbor.png" of 40 by 30 pixels
    And the project has a content type "Page" with fields:
      | uid   | name  | type      | required | options           |
      | title | Title | text      | yes      |                   |
      | photo | Photo | asset     |          | {"kind": "image"} |
      | body  | Body  | rich_text |          |                   |
      | flow  | Flow  | diagram   |          |                   |
    And "Eddie Editor" has created a "Page" entry with:
      """
      {
        "title": "Harbor opens",
        "photo": "{var:harbor.png}",
        "body": { "type": "doc", "content": [
          { "type": "paragraph", "content": [{ "type": "text", "text": "We open " }, { "type": "text", "text": "Monday", "marks": [{ "type": "bold" }] }, { "type": "text", "text": "." }] },
          { "type": "image", "attrs": { "assetId": "{var:harbor.png}", "alt": "The pier" } }
        ] },
        "flow": { "xml": "<mxGraphModel><root><mxCell id=\"0\"/></root></mxGraphModel>" }
      }
      """
    And a Markdown file "Page.md" with:
      """
      # {{title}}

      {{photo}}

      {{body}}

      {{flow}}
      """
    And the project has the Markdown template "Web page" for "Page" from "Page.md"
    When "Eddie Editor" exports the entry "Harbor opens" as Markdown with the template "Web page"
    And the job worker runs
    Then the exported zip holds the files:
      | Harbor opens.md                   |
      | Harbor opens_images/diagram-1.png |
      | Harbor opens_images/image-1.png   |
    And the exported Markdown reads:
      """
      # Harbor opens

      ![harbor](Harbor%20opens_images/image-1.png)

      We open **Monday**.

      ![The pier](Harbor%20opens_images/image-1.png)

      ![Flow](Harbor%20opens_images/diagram-1.png)
      """

  Scenario: A template that fills in no pictures makes a single Markdown file
    Given the project has an image asset "harbor.png" of 40 by 30 pixels
    And the project has a content type "Page" with fields:
      | uid   | name  | type  | required | options           |
      | title | Title | text  | yes      |                   |
      | photo | Photo | asset |          | {"kind": "image"} |
    And "Eddie Editor" has created a "Page" entry with:
      """
      { "title": "Harbor opens", "photo": "{var:harbor.png}" }
      """
    And a Markdown file "Title.md" with:
      """
      # {{title}}
      """
    And the project has the Markdown template "Title only" for "Page" from "Title.md"
    When "Eddie Editor" exports the entry "Harbor opens" as Markdown with the template "Title only"
    And the job worker runs
    Then the export is named "Harbor opens - Title only.md"
    And the export is a single Markdown file
    And the exported Markdown reads:
      """
      # Harbor opens
      """

  Scenario: Pictures and diagrams with a caption fill in as figures
    Given the project has an image asset "harbor.png" of 40 by 30 pixels
    And the project has a content type "Page" with fields:
      | uid   | name  | type      | required | options           |
      | title | Title | text      | yes      |                   |
      | photo | Photo | asset     |          | {"kind": "image"} |
      | body  | Body  | rich_text |          |                   |
      | flow  | Flow  | diagram   |          |                   |
    And "Eddie Editor" has created a "Page" entry with:
      """
      {
        "title": "Harbor opens",
        "photo": { "assetId": "{var:harbor.png}", "caption": "The new pier" },
        "body": { "type": "doc", "content": [
          { "type": "image", "attrs": { "assetId": "{var:harbor.png}", "alt": "The pier", "caption": "At dawn" } }
        ] },
        "flow": { "xml": "<mxGraphModel><root><mxCell id=\"0\"/></root></mxGraphModel>", "caption": "How boarding works" }
      }
      """
    And a Markdown file "Page.md" with:
      """
      {{photo}}

      {{body}}

      {{flow}}
      """
    And the project has the Markdown template "Web page" for "Page" from "Page.md"
    When "Eddie Editor" exports the entry "Harbor opens" as Markdown with the template "Web page"
    And the job worker runs
    Then the exported Markdown reads:
      """
      <figure>

      ![harbor](Harbor%20opens_images/image-1.png)

      <figcaption>The new pier</figcaption>
      </figure>

      <figure>

      ![The pier](Harbor%20opens_images/image-1.png)

      <figcaption>At dawn</figcaption>
      </figure>

      <figure>

      ![Flow](Harbor%20opens_images/diagram-1.png)

      <figcaption>How boarding works</figcaption>
      </figure>
      """

  Scenario: A caption with <, > or & fills in as text
    Given the project has an image asset "harbor.png" of 40 by 30 pixels
    And the project has a content type "Page" with fields:
      | uid   | name  | type  | required | options           |
      | title | Title | text  | yes      |                   |
      | photo | Photo | asset |          | {"kind": "image"} |
    And "Eddie Editor" has created a "Page" entry with:
      """
      { "title": "Harbor opens", "photo": { "assetId": "{var:harbor.png}", "caption": "Fish & <chips> at the pier" } }
      """
    And a Markdown file "Page.md" with:
      """
      {{photo}}
      """
    And the project has the Markdown template "Web page" for "Page" from "Page.md"
    When "Eddie Editor" exports the entry "Harbor opens" as Markdown with the template "Web page"
    And the job worker runs
    Then the exported Markdown reads:
      """
      <figure>

      ![harbor](Harbor%20opens_images/image-1.png)

      <figcaption>Fish &amp; &lt;chips&gt; at the pier</figcaption>
      </figure>
      """

  Scenario: Placeholders that match no field are warned about, and print nothing
    Given a Markdown file "Brief.md" with:
      """
      Missing: {{nope}}.
      """
    When "Adam Admin" adds the Markdown template "Markdown brief" for "Brief" from "Brief.md"
    Then the request succeeds with status 201
    And the template has the warning "{{nope}} doesn't match a field"
    When "Eddie Editor" exports the entry "Roof" as Markdown with the template "Markdown brief"
    And the job worker runs
    Then the exported Markdown reads:
      """
      Missing: .
      """

  Scenario: Mistakes in the placeholders are refused
    Given a Markdown file "Brief.md" with:
      """
      {{#contacts}} {{email}
      no end
      """
    When "Adam Admin" adds the Markdown template "Markdown brief" for "Brief" from "Brief.md"
    Then the request is refused with status 400 and code "invalid_markdown"
    And the error message contains "placeholders have mistakes"

  Scenario: A file that isn't text is refused
    Given a file "Brief.md" that isn't text
    When "Adam Admin" adds the Markdown template "Markdown brief" for "Brief" from "Brief.md"
    Then the request is refused with status 400 and code "invalid_markdown"
    And the error message contains "isn’t a text file"

  Scenario: A Markdown template can be at most 1 MB
    Given a file "Huge.md" of 2 MB
    When "Adam Admin" adds the Markdown template "Markdown brief" for "Brief" from "Huge.md"
    Then the request is refused with status 413

  Scenario: Renaming, replacing, downloading and deleting a Markdown template
    Given a Markdown file "One.md" with:
      """
      One {{title}}
      """
    And a Markdown file "Two.md" with:
      """
      Two {{title}}
      """
    And the project has the Markdown template "Brief" for "Brief" from "One.md"
    When "Adam Admin" renames the template "Brief" to "Brief notes"
    Then the request succeeds
    And the response contains:
      """
      { "name": "Brief notes", "kind": "markdown", "version": 2 }
      """
    When "Adam Admin" replaces the file of the template "Brief notes" with "Two.md"
    Then the request succeeds
    And the response contains:
      """
      { "version": 3, "file": { "filename": "Two.md" } }
      """
    When "Eddie Editor" downloads the file of the template "Brief notes"
    Then the request succeeds
    And the response has the header "Content-Type" containing "text/markdown"
    And the response has the header "Content-Disposition" containing "attachment; filename=\"Two.md\""
    And the downloaded Markdown file reads:
      """
      Two {{title}}
      """
    When "Eddie Editor" exports the entry "Roof" as Markdown with the template "Brief notes"
    And the job worker runs
    Then the exported Markdown reads:
      """
      Two Roof
      """
    When "Adam Admin" deletes the template "Brief notes"
    Then the request succeeds with status 204

  Scenario: Markdown templates make Markdown files only
    Given a Markdown file "Brief.md" with:
      """
      # {{title}}
      """
    And the project has the Markdown template "Markdown brief" for "Brief" from "Brief.md"
    When "Eddie Editor" exports the entry "Roof" as PDF with the template "Markdown brief"
    Then the request is refused with status 400 and code "format_unavailable"
    And the response contains:
      """
      { "details": { "formats": ["md"] } }
      """
    And the error message contains "it makes Markdown files only"

  Scenario: Word templates and designed templates say which files they make
    Given a Word file "Brief.docx" with the paragraphs:
      """
      Brief: {{title}}
      """
    And the project has the Word template "Word brief" for "Brief" from "Brief.docx"
    And the project has a document template "Report" for "Brief"
    When "Eddie Editor" exports the entry "Roof" as Markdown with the template "Word brief"
    Then the request is refused with status 400 and code "format_unavailable"
    When "Eddie Editor" exports the entry "Roof" as Markdown with the template "Report"
    Then the request succeeds with status 202

  Scenario: A Markdown template can't be copied as a template designed in the editor
    Given a Markdown file "Brief.md" with:
      """
      # {{title}}
      """
    And the project has the Markdown template "Markdown brief" for "Brief" from "Brief.md"
    When "Adam Admin" creates a document template "Copy" for "Brief" as a copy of "Markdown brief"
    Then the request is refused with status 400
    And the error message contains "download its file and upload it again"

  Scenario: The starter file has a placeholder for every field and fills in as it is
    When "Adam Admin" downloads the starter Markdown file for "Brief"
    Then the request succeeds
    And the response has the header "Content-Type" containing "text/markdown"
    And the response has the header "Content-Disposition" containing "attachment; filename=\"Brief template.md\""
    When "Adam Admin" adds the Markdown template "Starter" for "Brief" from "Brief template.md"
    Then the request succeeds with status 201
    And the template has no warnings
    When "Eddie Editor" exports the entry "Roof" as Markdown with the template "Starter"
    And the job worker runs
    Then the exported Markdown shows:
      """
      # Roof
      """
    And the exported Markdown shows:
      """
      **Email:** x@example.com
      """
    And the exported Markdown shows:
      """
      | Tiles | 900 |
      """
    And the exported Markdown doesn't show "{{"

  Scenario: Filling in a Markdown template in another language
    Given the project has the languages:
      | code  | name    |
      | en-us | English |
      | fr-fr | French  |
    And a Markdown file "Brief.md" with:
      """
      {{title}} {{$locale}}
      """
    And the project has the Markdown template "Markdown brief" for "Brief" from "Brief.md"
    When "Eddie Editor" exports the entry "Roof" as Markdown with the template "Markdown brief" in "fr-fr"
    And the job worker runs
    Then the exported Markdown reads:
      """
      Roof fr-fr
      """
