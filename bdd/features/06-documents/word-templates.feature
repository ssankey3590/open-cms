Feature: Word templates
  A Word template is a .docx file written in Word, with {{placeholders}} where the entry's
  values go. It's filled in when an entry is exported, and makes Word files only. The file goes
  to other people, so anything that runs or fetches when it's opened (macros, embedded objects,
  links to outside files) is refused when it's uploaded.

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
        "title": "Roof", "notes": "Line one\nLine two", "price": 1200, "urgent": true, "stage": "live", "tags": ["a", "b"],
        "owner": "{entry:Ann}", "specs": { "weight": 3 }, "contacts": [{ "email": "x@example.com" }, { "email": "z@example.com" }],
        "sections": [{ "_block": "quote", "text": "Q1" }, { "_block": "note", "text": "N1" }]
      }
      """

  Scenario: Uploading a Word template
    Given a Word file "Brief.docx" with the paragraphs:
      """
      Brief: {{title}}
      Price: {{price}}
      """
    When "Adam Admin" adds the Word template "Word brief" for "Brief" from "Brief.docx"
    Then the request succeeds with status 201
    And the response contains:
      """
      { "name": "Word brief", "kind": "docx", "contentTypeUid": "brief", "file": { "filename": "Brief.docx" }, "placeholders": 2, "version": 1, "layout": [] }
      """
    And the template has no warnings
    When "Eddie Editor" lists the document templates for "Brief"
    Then the response contains:
      """
      [{ "name": "Word brief", "kind": "docx" }]
      """

  Scenario: Only people who manage templates can upload one
    Given a Word file "Brief.docx" with the paragraphs:
      """
      Brief: {{title}}
      """
    When "Eddie Editor" adds the Word template "Word brief" for "Brief" from "Brief.docx"
    Then the request is refused with status 403

  Scenario: Placeholders, loops and conditions are filled in
    Given a Word file "Brief.docx" with the paragraphs:
      """
      Brief: {{title}} ({{$title}})
      Price: {{price}} Urgent: {{urgent}} Stage: {{stage}} Tags: {{tags}} Owner: {{owner}} Weight: {{specs.weight}}
      {{#urgent}}URGENT{{/urgent}}{{^urgent}}not urgent{{/urgent}} {{#stage=Live}}is live{{/stage=Live}}
      {{notes}}
      {{#contacts}}
      Contact: {{email}} for {{title}}
      {{/contacts}}
      {{#tags}}[{{.}}]{{/tags}}
      {{#sections}}{{#$block=quote}}Quote: {{text}}{{/$block=quote}}{{#$block=note}} Note: {{text}}{{/$block=note}}{{/sections}}
      """
    And the project has the Word template "Word brief" for "Brief" from "Brief.docx"
    When "Eddie Editor" exports the entry "Roof" as Word with the template "Word brief"
    And the job worker runs
    Then the export is named "Roof - Word brief.docx"
    And the exported Word document reads:
      """
      Brief: Roof (Roof)
      Price: 1200 Urgent: Yes Stage: Live Tags: a, b Owner: Ann Weight: 3
      URGENT is live
      Line one
      Line two
      Contact: x@example.com for Roof
      Contact: z@example.com for Roof
      [a][b]
      Quote: Q1 Note: N1
      """

  Scenario: Placeholders work when Word splits them into pieces
    Given a Word file "Brief.docx" with one paragraph typed in the pieces:
      | Brief: {{ti      |
      | tle}} for {{pri  |
      | ce}}             |
    And the project has the Word template "Word brief" for "Brief" from "Brief.docx"
    When "Eddie Editor" exports the entry "Roof" as Word with the template "Word brief"
    And the job worker runs
    Then the exported Word document reads:
      """
      Brief: Roof for 1200
      """

  Scenario: Placeholders work in the footer too
    Given a Word file "Brief.docx" with the footer "Language: {{$locale}}" and the paragraphs:
      """
      {{title}}
      """
    And the project has the Word template "Word brief" for "Brief" from "Brief.docx"
    When "Eddie Editor" exports the entry "Roof" as Word with the template "Word brief"
    And the job worker runs
    Then the exported Word document's footer shows "Language: en-us"

  Scenario: Placeholders that match no field are warned about, and print nothing
    Given a Word file "Brief.docx" with the paragraphs:
      """
      Missing: {{nope}}.
      Item: {{.}}
      """
    When "Adam Admin" adds the Word template "Word brief" for "Brief" from "Brief.docx"
    Then the request succeeds with status 201
    And the template has the warning "{{nope}} doesn't match a field"
    And the template has the warning "{{.}} only works inside a loop over a list"
    When "Eddie Editor" exports the entry "Roof" as Word with the template "Word brief"
    And the job worker runs
    Then the exported Word document shows "Missing: ."

  Scenario: Mistakes in the placeholders are refused
    Given a Word file "Brief.docx" with the paragraphs:
      """
      {{#contacts}} {{email}
      no end
      """
    When "Adam Admin" adds the Word template "Word brief" for "Brief" from "Brief.docx"
    Then the request is refused with status 400 and code "invalid_docx"
    And the error message contains "placeholders have mistakes"

  Scenario Outline: Files that could run or fetch something are refused
    Given a Word file "Brief.docx" with the paragraphs:
      """
      Brief: {{title}}
      """
    And the Word file "Brief.docx" <problem>
    When "Adam Admin" adds the Word template "Word brief" for "Brief" from "Brief.docx"
    Then the request is refused with status 400 and code "invalid_docx"
    And the error message contains "<message>"
    And the project keeps 0 Word template files

    Examples:
      | problem                                   | message                       |
      | contains macros                           | macros                        |
      | contains an embedded object               | embedded objects              |
      | shows a picture linked from another server | links to outside files        |

  Scenario: Links to websites in the text are fine
    Given a Word file "Brief.docx" with the paragraphs:
      """
      Brief: {{title}}
      """
    And the Word file "Brief.docx" has a link to a website
    When "Adam Admin" adds the Word template "Word brief" for "Brief" from "Brief.docx"
    Then the request succeeds with status 201

  Scenario: A file that isn't a Word document is refused
    Given a file "Brief.docx" that isn't a Word document
    When "Adam Admin" adds the Word template "Word brief" for "Brief" from "Brief.docx"
    Then the request is refused with status 400 and code "invalid_docx"
    And the error message contains "isn’t a Word document"

  Scenario: A Word template can be at most 10 MB
    Given a file "Huge.docx" of 11 MB
    When "Adam Admin" adds the Word template "Word brief" for "Brief" from "Huge.docx"
    Then the request is refused with status 413
    And the project keeps 0 Word template files

  Scenario: Renaming, replacing, downloading and deleting a Word template
    Given a Word file "One.docx" with the paragraphs:
      """
      One {{title}}
      """
    And a Word file "Two.docx" with the paragraphs:
      """
      Two {{title}}
      """
    And the project has the Word template "Brief" for "Brief" from "One.docx"
    When "Adam Admin" renames the template "Brief" to "Brief letter"
    Then the request succeeds
    And the response contains:
      """
      { "name": "Brief letter", "kind": "docx", "version": 2 }
      """
    When "Adam Admin" replaces the file of the template "Brief letter" with "Two.docx"
    Then the request succeeds
    And the response contains:
      """
      { "version": 3, "file": { "filename": "Two.docx" } }
      """
    And the project keeps 1 Word template file
    When "Eddie Editor" downloads the file of the template "Brief letter"
    Then the request succeeds
    And the response has the header "Content-Disposition" containing "attachment; filename=\"Two.docx\""
    And the downloaded Word file reads:
      """
      Two {{title}}
      """
    When "Adam Admin" deletes the template "Brief letter"
    Then the request succeeds with status 204
    And the project keeps 0 Word template files

  Scenario: Word templates make Word files only
    Given a Word file "Brief.docx" with the paragraphs:
      """
      Brief: {{title}}
      """
    And the project has the Word template "Word brief" for "Brief" from "Brief.docx"
    When "Eddie Editor" exports the entry "Roof" as PDF with the template "Word brief"
    Then the request is refused with status 400 and code "format_unavailable"
    And the response contains:
      """
      { "details": { "formats": ["docx"] } }
      """
    And the error message contains "it makes Word files only"

  Scenario: A Word template can't be copied as a template designed in the editor
    Given a Word file "Brief.docx" with the paragraphs:
      """
      Brief: {{title}}
      """
    And the project has the Word template "Word brief" for "Brief" from "Brief.docx"
    When "Adam Admin" creates a document template "Copy" for "Brief" as a copy of "Word brief"
    Then the request is refused with status 400
    And the error message contains "download its file and upload it again"

  Scenario: The starter file has a placeholder for every field and fills in as it is
    When "Adam Admin" downloads the starter Word file for "Brief"
    Then the request succeeds
    And the response has the header "Content-Type" containing "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    When "Adam Admin" adds the Word template "Starter" for "Brief" from "Brief template.docx"
    Then the request succeeds with status 201
    And the template has no warnings
    When "Eddie Editor" exports the entry "Roof" as Word with the template "Starter"
    And the job worker runs
    Then the exported Word document shows "Brief: Roof"
    And the exported Word document shows "Email: x@example.com"
    And the exported Word document shows "• a"
    And the exported Word document doesn't show "{{"

  Scenario: Filling in a Word template in another language
    Given the project has the languages:
      | code  | name    |
      | en-us | English |
      | fr-fr | French  |
    And a Word file "Brief.docx" with the paragraphs:
      """
      {{title}} {{$locale}}
      """
    And the project has the Word template "Word brief" for "Brief" from "Brief.docx"
    When "Eddie Editor" exports the entry "Roof" as Word with the template "Word brief" in "fr-fr"
    And the job worker runs
    Then the exported Word document reads:
      """
      Roof fr-fr
      """
