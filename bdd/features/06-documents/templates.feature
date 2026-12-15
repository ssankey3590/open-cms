Feature: Document templates
  A document template decides how an entry prints: which fields appear, in what order, with
  what headings, and on what paper. Each template belongs to one content type. Every content
  type also has a default template that lists all its fields, so exporting works from the start.
  Creating and changing templates needs "Manage document templates" (admins, by default);
  anyone who can read entries can pick one to export with.

  Background:
    Given a project "Field Guide" with members:
      | name           | role       |
      | Olive Owner    | owner      |
      | Adam Admin     | admin      |
      | Eddie Editor   | editor     |
      | Sam Subscriber | subscriber |
    And the project has a content type "Brief" with fields:
      | uid     | name    | type      | required |
      | title   | Title   | text      | yes      |
      | summary | Summary | multiline |          |
    And "Eddie Editor" has created a "Brief" entry with:
      """
      { "title": "Kickoff", "summary": "Line one\nLine two" }
      """

  Scenario: Every content type has a default template listing its fields
    When "Sam Subscriber" opens the default template for "Brief"
    Then the request succeeds
    And the response contains:
      """
      { "id": null, "name": "Default", "contentTypeUid": "brief", "version": 0, "warnings": [] }
      """
    And the template's first blocks are:
      | type    | content             |
      | heading | {{title\|Untitled}} |
      | text    | Brief               |
      | heading | Summary             |
      | text    | {{summary}}         |

  Scenario: An admin creates a template, which starts as a copy of the default
    When "Adam Admin" creates a document template "Report" for "Brief"
    Then the request succeeds with status 201
    And the response contains:
      """
      { "name": "Report", "kind": "blocks", "contentTypeUid": "brief", "version": 1 }
      """
    And the template's first blocks are:
      | type    | content             |
      | heading | {{title\|Untitled}} |
      | text    | Brief               |
    When "Sam Subscriber" lists the document templates for "Brief"
    Then the response contains:
      """
      [{ "name": "Report", "kind": "blocks", "version": 1 }]
      """

  Scenario: People who don't manage templates can read them but not change them
    Given the project has a document template "Report" for "Brief"
    When "Eddie Editor" creates a document template "Mine" for "Brief"
    Then the request is refused with status 403
    When "Eddie Editor" saves the template "Report" with layout:
      """
      [{ "type": "text", "text": "Mine now" }]
      """
    Then the request is refused with status 403
    When "Eddie Editor" deletes the template "Report"
    Then the request is refused with status 403
    When "Eddie Editor" opens the template "Report"
    Then the request succeeds

  Scenario: A placeholder for a field that doesn't exist is only a warning
    Given the project has a document template "Report" for "Brief"
    When "Adam Admin" saves the template "Report" with layout:
      """
      [{ "type": "heading", "level": 1, "text": "{{title}}" }, { "type": "text", "text": "{{nope}}" }]
      """
    Then the request succeeds
    And the response's "version" is "2"
    And the template has the warning "There's no field \"nope\""

  Scenario: Showing blocks for one block type needs that block type
    Given the project has a content type "Article" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "parts", "displayName": "Parts", "type": "blocks", "blocks": [
          { "uid": "quote", "displayName": "Quote", "type": "group", "fields": [{ "uid": "text", "displayName": "Text", "type": "text" }] },
          { "uid": "list", "displayName": "List", "type": "group", "fields": [{ "uid": "items", "displayName": "Items", "type": "text", "multiple": true }] }
        ] }
      ]
      """
    And the project has a document template "Layout" for "Article"
    When "Adam Admin" saves the template "Layout" with layout:
      """
      [{ "type": "repeat", "path": "parts", "alias": "part", "children": [
        { "type": "if", "path": "part.$block", "children": [{ "type": "list", "path": "part.items" }] }
      ] }]
      """
    Then the request succeeds
    And the template has the warning "A \"$block\" test needs Equals: the block type whose blocks it shows"
    When "Adam Admin" saves the template "Layout" with layout:
      """
      [{ "type": "repeat", "path": "parts", "alias": "part", "children": [
        { "type": "if", "path": "part.$block", "equals": "lists", "children": [{ "type": "list", "path": "part.items" }] }
      ] }]
      """
    Then the request succeeds
    And the template has the warning "\"lists\" isn't a block type of \"Parts\""
    When "Adam Admin" saves the template "Layout" with layout:
      """
      [{ "type": "repeat", "path": "parts", "alias": "part", "children": [
        { "type": "if", "path": "part.$block", "equals": "list", "children": [{ "type": "list", "path": "part.items" }] }
      ] }]
      """
    Then the request succeeds
    And the template has no warnings

  Scenario: A malformed template is refused
    Given the project has a document template "Report" for "Brief"
    When "Adam Admin" saves the template "Report" with layout:
      """
      [{ "type": "script", "text": "alert(1)" }]
      """
    Then the request is refused with status 400 and code "invalid_template"

  Scenario: Two people change the same template
    Given the project has a document template "Report" for "Brief"
    And "Adam Admin" has opened the template "Report"
    And "Olive Owner" has opened the template "Report"
    When "Olive Owner" saves the template "Report" with layout:
      """
      [{ "type": "text", "text": "Olive's version" }]
      """
    Then the request succeeds
    When "Adam Admin" saves the template "Report" with layout:
      """
      [{ "type": "text", "text": "Adam's version" }]
      """
    Then the request is refused with status 409 and code "stale_version"
    And the error message contains "changed by someone else"

  Scenario: Template names are unique for a content type
    Given the project has a document template "Report" for "Brief"
    When "Adam Admin" creates a document template "Report" for "Brief"
    Then the request is refused with status 409

  Scenario: Copying another template
    Given the project has a document template "Report" for "Brief" with layout:
      """
      [{ "type": "text", "text": "Custom" }]
      """
    When "Adam Admin" creates a document template "Report copy" for "Brief" as a copy of "Report"
    Then the request succeeds with status 201
    And the response contains:
      """
      { "name": "Report copy", "layout": [{ "type": "text", "text": "Custom" }] }
      """

  Scenario: Deleting a template keeps the files exported with it
    Given the project has a document template "Report" for "Brief"
    And "Eddie Editor" exports the entry "Kickoff" as PDF with the template "Report"
    And the job worker runs
    When "Adam Admin" deletes the template "Report"
    Then the request succeeds with status 204
    When "Eddie Editor" downloads the export
    Then the request succeeds
    When "Adam Admin" lists the document templates for "Brief"
    Then the response contains:
      """
      []
      """

  Scenario: Placeholders print field values
    Given the project has a content type "Visit" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "notes", "displayName": "Notes", "type": "multiline" },
        { "uid": "urgent", "displayName": "Urgent", "type": "boolean" },
        { "uid": "stage", "displayName": "Stage", "type": "select", "options": { "choices": [{ "value": "live", "label": "Live" }, { "value": "old", "label": "Retired" }] } },
        { "uid": "contact", "displayName": "Contact", "type": "group", "fields": [{ "uid": "email", "displayName": "Email", "type": "text" }] }
      ]
      """
    And the project has a document template "Visit sheet" for "Visit" with layout:
      """
      [
        { "type": "heading", "level": 1, "text": "Visit: {{title}}" },
        { "type": "text", "text": "Contact: {{contact.email}}" },
        { "type": "text", "text": "Stage: {{stage}}" },
        { "type": "text", "text": "Urgent: {{urgent}}" },
        { "type": "text", "text": "Notes: {{notes|Not given}}" }
      ]
      """
    And "Eddie Editor" has created a "Visit" entry with:
      """
      { "title": "Site survey", "stage": "live", "urgent": true, "contact": { "email": "ada@example.com" } }
      """
    When "Eddie Editor" exports the entry "Site survey" as PDF with the template "Visit sheet"
    And the job worker runs
    Then the exported PDF reads:
      """
      Visit: Site survey
      Contact: ada@example.com
      Stage: Live
      Urgent: Yes
      Notes: Not given
      """

  Scenario: Repeating blocks for each item, and showing them only when a field is filled in
    Given the project has a content type "Visit" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "notes", "displayName": "Notes", "type": "multiline" },
        { "uid": "urgent", "displayName": "Urgent", "type": "boolean" },
        { "uid": "stage", "displayName": "Stage", "type": "select", "options": { "choices": [{ "value": "live", "label": "Live" }, { "value": "old", "label": "Retired" }] } },
        { "uid": "contacts", "displayName": "Contacts", "type": "group", "multiple": true, "fields": [{ "uid": "name", "displayName": "Name", "type": "text" }] }
      ]
      """
    And the project has a document template "Visit sheet" for "Visit" with layout:
      """
      [
        { "type": "repeat", "path": "contacts", "alias": "contact", "children": [
          { "type": "text", "text": "{{contact.$index}}. {{contact.name}}" }
        ] },
        { "type": "if", "path": "urgent", "children": [{ "type": "text", "text": "URGENT" }] },
        { "type": "if", "path": "stage", "equals": "live", "children": [{ "type": "text", "text": "Live now" }] },
        { "type": "if", "path": "stage", "equals": "old", "children": [{ "type": "text", "text": "Retired" }] },
        { "type": "if", "path": "notes", "not": true, "children": [{ "type": "text", "text": "No notes" }] }
      ]
      """
    And "Eddie Editor" has created a "Visit" entry with:
      """
      { "title": "Site survey", "stage": "live", "urgent": true, "contacts": [{ "name": "Ada" }, { "name": "Grace" }] }
      """
    When "Eddie Editor" exports the entry "Site survey" as PDF with the template "Visit sheet"
    And the job worker runs
    Then the exported PDF reads:
      """
      1. Ada
      2. Grace
      URGENT
      Live now
      No notes
      """

  Scenario: Paper size, colors, page header and footer
    Given the project has a document template "Report" for "Brief" with:
      """
      {
        "theme": { "color": "#1A5276" },
        "page": {
          "size": "A4",
          "header": { "left": "{{title}}", "right": "Confidential" },
          "footer": { "left": "Field Guide", "right": "Page {{$page}}" }
        }
      }
      """
    When "Eddie Editor" exports the entry "Kickoff" as PDF with the template "Report"
    And the job worker runs
    Then the exported PDF is printed on A4 paper
    And the exported PDF's headings are colored "#1A5276"
    When "Eddie Editor" exports the entry "Kickoff" as Word with the template "Report"
    And the job worker runs
    Then the exported Word document is printed on A4 paper
    And the exported Word document's header shows "Kickoff"
    And the exported Word document's header shows "Confidential"
    And the exported Word document's footer shows "Field Guide"
    And the exported Word document's footer has the page number

  Scenario: The default template prints on Letter paper with page numbers
    When "Eddie Editor" exports the entry "Kickoff" as Word
    And the job worker runs
    Then the exported Word document is printed on Letter paper
    And the exported Word document's footer shows "Page"
    And the exported Word document's footer has the page number

  Scenario: Numbered headings, a new page, and blocks for one kind of file only
    Given the project has a document template "Report" for "Brief" with layout:
      """
      [
        { "type": "heading", "level": 1, "numbered": true, "text": "Scope" },
        { "type": "heading", "level": 2, "numbered": true, "text": "Goals" },
        { "type": "heading", "level": 1, "numbered": true, "text": "Plan", "pageBreakBefore": true },
        { "type": "text", "text": "Only in the PDF", "only": "pdf" },
        { "type": "text", "text": "Only in Word", "only": "docx" }
      ]
      """
    When "Eddie Editor" exports the entry "Kickoff" as PDF with the template "Report"
    And the job worker runs
    Then the exported PDF reads:
      """
      1 Scope
      1.1 Goals
      2 Plan
      Only in the PDF
      """
    And the exported PDF starts a new page before the heading "2 Plan"
    When "Eddie Editor" exports the entry "Kickoff" as Word with the template "Report"
    And the job worker runs
    Then the exported Word document shows "Only in Word"
    And the exported Word document doesn't show "Only in the PDF"

  Scenario: The builder's block list tags blocks made for one kind of file
    Given the project has a document template "Report" for "Brief" with layout:
      """
      [
        { "type": "text", "text": "Everywhere" },
        { "type": "text", "text": "Only in the PDF", "only": "pdf" },
        { "type": "text", "text": "Only in Word", "only": "docx" },
        { "type": "text", "text": "Only in Markdown", "only": "md" }
      ]
      """
    When "Adam Admin" opens the template "Report" in the builder
    Then the builder's block list shows:
      | block                   | tag           |
      | Text · Everywhere       |               |
      | Text · Only in the PDF  | PDF only      |
      | Text · Only in Word     | Word only     |
      | Text · Only in Markdown | Markdown only |

  Scenario: A heading's number is one space from its text
    Given the project has a document template "Report" for "Brief" with layout:
      """
      [
        { "type": "heading", "level": 1, "numbered": true, "text": "Scope" },
        { "type": "heading", "level": 2, "numbered": true, "text": "Goals" }
      ]
      """
    When "Eddie Editor" exports the entry "Kickoff" as PDF with the template "Report"
    And the job worker runs
    Then the exported PDF's headings read:
      """
      1 Scope
      1.1 Goals
      """
    When "Eddie Editor" exports the entry "Kickoff" as Word with the template "Report"
    And the job worker runs
    Then the exported Word document has the paragraphs:
      """
      1 Scope
      1.1 Goals
      """

  Scenario: Numbers in letters or roman numerals, with words around them
    Given the project has a document template "Report" for "Brief" with layout:
      """
      [
        { "type": "heading", "level": 1, "numbered": true, "numbering": { "style": "upper-alpha", "format": "Appendix #:" }, "text": "Glossary" },
        { "type": "heading", "level": 2, "numbered": true, "numbering": { "style": "lower-roman" }, "text": "Terms" },
        { "type": "heading", "level": 2, "numbered": true, "numbering": { "style": "lower-roman" }, "text": "Sources" },
        { "type": "heading", "level": 3, "numbered": true, "numbering": { "style": "lower-alpha", "format": "(#)", "levelOnly": true }, "text": "Notes" },
        { "type": "heading", "level": 1, "numbered": true, "numbering": { "style": "upper-roman", "format": "Part #." }, "text": "Index" },
        { "type": "heading", "level": 2, "numbered": true, "text": "Names" }
      ]
      """
    When "Eddie Editor" exports the entry "Kickoff" as PDF with the template "Report"
    And the job worker runs
    Then the exported PDF's headings read:
      """
      Appendix A: Glossary
      A.i Terms
      A.ii Sources
      (a) Notes
      Part II. Index
      II.1 Names
      """
    When "Eddie Editor" exports the entry "Kickoff" as Markdown with the template "Report"
    And the job worker runs
    Then the exported Markdown shows:
      """
      # Part II. Index
      """

  Scenario: Subheadings numbered under a chapter whose heading shows no number
    Given the project has a document template "Report" for "Brief" with layout:
      """
      [
        { "type": "heading", "level": 1, "numbered": true, "numbering": { "hidden": true, "start": "2" }, "text": "Chapter 2: Design" },
        { "type": "heading", "level": 2, "numbered": true, "text": "Goals" },
        { "type": "heading", "level": 2, "numbered": true, "text": "Risks" },
        { "type": "heading", "level": 1, "numbered": true, "numbering": { "hidden": true }, "text": "Chapter 3: Build" },
        { "type": "heading", "level": 2, "numbered": true, "text": "Plan" }
      ]
      """
    When "Eddie Editor" exports the entry "Kickoff" as PDF with the template "Report"
    And the job worker runs
    Then the exported PDF's headings read:
      """
      Chapter 2: Design
      2.1 Goals
      2.2 Risks
      Chapter 3: Build
      3.1 Plan
      """

  Scenario: Setting a heading's number by hand
    Given the project has a document template "Report" for "Brief" with layout:
      """
      [
        { "type": "heading", "level": 1, "text": "Chapter 2" },
        { "type": "heading", "level": 2, "numbered": true, "numbering": { "start": "2.1" }, "text": "Goals" },
        { "type": "heading", "level": 2, "numbered": true, "text": "Risks" },
        { "type": "heading", "level": 1, "text": "Chapter 5" },
        { "type": "heading", "level": 2, "numbered": true, "numbering": { "start": "5.1" }, "text": "Launch" }
      ]
      """
    When "Eddie Editor" exports the entry "Kickoff" as PDF with the template "Report"
    And the job worker runs
    Then the exported PDF's headings read:
      """
      Chapter 2
      2.1 Goals
      2.2 Risks
      Chapter 5
      5.1 Launch
      """

  Scenario: Heading numbers that can't be printed are refused
    Given the project has a document template "Report" for "Brief"
    When "Adam Admin" saves the template "Report" with layout:
      """
      [{ "type": "heading", "level": 2, "numbered": true, "numbering": { "start": "1.2.3" }, "text": "Goals" }]
      """
    Then the request is refused with status 400 and code "invalid_template"
    And the response contains:
      """
      { "details": { "errors": [{ "message": "A level 2 heading's number has at most 2 parts, like 2.1" }] } }
      """
    When "Adam Admin" saves the template "Report" with layout:
      """
      [{ "type": "heading", "level": 1, "numbered": true, "numbering": { "format": "Section" }, "text": "Goals" }]
      """
    Then the request is refused with status 400 and code "invalid_template"
    And the response contains:
      """
      { "details": { "errors": [{ "message": "Put # where the number goes, like Section #" }] } }
      """
