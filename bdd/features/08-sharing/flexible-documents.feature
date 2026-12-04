Feature: Flexible documents
  A flexible document keeps a few fixed fields and takes the rest as pages the writer adds,
  each one of the team's sections. A content type becomes one with a modular blocks field
  that takes its block types from the team's sections. Once a kind of document always has
  the same pages, an entry's shape can become a fixed content type.

  Background:
    Given a team "Northwind" with members:
      | name      | role  |
      | Ada Admin | admin |
    And the team "Northwind" has the built-in sections
    And a project "Proposals" in team "Northwind" with members:
      | name        | role   |
      | Ada Admin   | owner  |
      | Olive Owner | owner  |
      | Ed Editor   | editor |

  Scenario: A blocks field that uses the team's sections gets them as its block types
    When "Ada Admin" sends POST "/api/projects/{project}/content-types" with:
      """
      {
        "title": "Report",
        "schema": [
          { "uid": "title", "displayName": "Title", "type": "text", "required": true },
          { "uid": "pages", "displayName": "Pages", "type": "blocks", "library": true,
            "blocks": [{ "uid": "mine", "displayName": "Mine", "type": "group", "fields": [{ "uid": "x", "displayName": "X", "type": "text" }] }] }
        ]
      }
      """
    Then the request succeeds with status 201
    And the "report" content type of project "Proposals" offers the pages "Text, Table, Diagram, Image, Key facts"

  Scenario Outline: One field at the top level takes the team's sections
    When "Ada Admin" sends POST "/api/projects/{project}/content-types" with:
      """
      {
        "title": "Report",
        "schema": [
          { "uid": "title", "displayName": "Title", "type": "text", "required": true },
          <field>
        ]
      }
      """
    Then the content type is refused because "<reason>"

    Examples:
      | field                                                                                                                                                                                       | reason                                                   |
      | {"uid": "pages", "displayName": "Pages", "type": "blocks", "library": true, "blocks": []}, {"uid": "more", "displayName": "More", "type": "blocks", "library": true, "blocks": []}            | Only one field can use the team’s sections               |
      | {"uid": "part", "displayName": "Part", "type": "group", "fields": [{"uid": "pages", "displayName": "Pages", "type": "blocks", "library": true, "blocks": []}]}                                | Only a top-level blocks field can use the team’s sections |

  Scenario: Turning the setting off keeps the sections as the field's own block types
    Given the project has a flexible content type "Report"
    When "Ada Admin" stops the "pages" field of the "report" content type taking the team's sections
    Then the request succeeds
    And the "report" content type of project "Proposals" is at version 2
    When "Ada Admin" creates the section "Risks" in team "Northwind"
    Then the "report" content type of project "Proposals" is at version 2
    And the "report" content type of project "Proposals" offers the pages "Text, Table, Diagram, Image, Key facts"

  Scenario: An entry's shape becomes a fixed content type, with a copy of the entry
    Given the project has a flexible content type "Report"
    And "Ada Admin" has created a "Report" entry with:
      """
      {
        "title": "Q3",
        "pages": [
          { "_block": "text", "title": "Background",
            "body": { "type": "doc", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "It began." }] }] } },
          { "_block": "key_facts", "title": "Numbers", "facts": [{ "item": "Budget", "detail": "1M" }] }
        ]
      }
      """
    When "Ada Admin" makes a content type "Quarterly report" from the entry "Q3"
    Then the request succeeds with status 201
    And the response contains:
      """
      { "contentType": { "uid": "quarterly_report", "titleField": "title", "version": 1 }, "skippedPages": [] }
      """
    And the new content type has the fields:
      | uid        | type  |
      | title      | text  |
      | background | group |
      | numbers    | group |
    And the new content type has the form steps "Details, Background, Numbers"
    And the copy of the entry is a draft with:
      """
      {
        "title": "Q3",
        "fields": {
          "title": "Q3",
          "background": { "body": { "type": "doc", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "It began." }] }] } },
          "numbers": { "facts": [{ "item": "Budget", "detail": "1M" }] }
        }
      }
      """
    And the entry "Q3" in project "Proposals" still has 2 pages

  Scenario: The copy of the entry is optional
    Given the project has a flexible content type "Report"
    And "Ada Admin" has created a "Report" entry with:
      """
      { "title": "Q3", "pages": [{ "_block": "text", "title": "Background", "body": null }] }
      """
    When "Ada Admin" makes a content type "Report shape" from the entry "Q3", without copying the entry
    Then the request succeeds with status 201
    And the response contains:
      """
      { "contentType": { "uid": "report_shape" }, "entry": null }
      """
    When "Ada Admin" sends GET "/api/projects/{project}/entries?contentType=report_shape"
    Then the response contains:
      """
      { "total": 0 }
      """

  Scenario: Translations of the fixed fields go along with the copy
    Given the project has a flexible content type "Report"
    And "Ada Admin" has created a "Report" entry with:
      """
      { "title": "Q3", "pages": [{ "_block": "text", "title": "Background", "body": null }] }
      """
    And the project "Proposals" is written in English and French, with the "title" of "report" translatable
    And "Ada Admin" has translated the "title" of the entry "Q3" into "fr-fr" as "T3"
    When "Ada Admin" makes a content type "Quarterly report" from the entry "Q3"
    Then the request succeeds with status 201
    And the copy of the entry is a draft with:
      """
      { "translations": { "fr-fr": { "title": "T3" } } }
      """

  Scenario: Pages of a removed section are left out, named by their title
    Given the project has a flexible content type "Report"
    And "Ada Admin" has created the section "Risks" in team "Northwind"
    And "Ada Admin" has created a "Report" entry with:
      """
      {
        "title": "Q3",
        "pages": [
          { "_block": "text", "title": "Background", "body": null },
          { "_block": "risks", "title": "Flood", "body": null }
        ]
      }
      """
    And "Ada Admin" has removed the section "Risks" from team "Northwind", confirming any breaking changes
    When "Ada Admin" makes a content type "Quarterly report" from the entry "Q3"
    Then the request succeeds with status 201
    And the response contains:
      """
      { "skippedPages": ["Flood (removed section \"risks\")"] }
      """
    And the new content type has the fields:
      | uid        | type  |
      | title      | text  |
      | background | group |

  Scenario: Only flexible entries, and only a UID not taken
    Given the project has a flexible content type "Report"
    And the project has a content type "Memo" with fields:
      | uid   | name  | type | required |
      | title | Title | text | yes      |
    And "Ada Admin" has created a "Report" entry titled "Q3"
    And "Ada Admin" has created a "Memo" entry titled "Note to self"
    When "Ada Admin" makes a content type "Quarterly report" from the entry "Note to self"
    Then the request is refused with status 400
    And the error message contains "isn't a flexible document"
    When "Ada Admin" makes a content type "Memo" from the entry "Q3"
    Then the request is refused with status 409
    And the error message contains "A content type with uid \"memo\" already exists"

  Scenario Outline: What the entry editor offers depends on who opens it
    Given the project has a flexible content type "Report"
    And "Ada Admin" has created a "Report" entry titled "Q3"
    When "<person>" opens the flexible document "Q3"
    Then the response contains:
      """
      { "actions": { "canCreateSections": <new sections>, "canManageContentTypes": <make content type> } }
      """
    When "<person>" makes a content type "Quarterly report" from the entry "Q3"
    Then the request <outcome>

    Examples:
      | person      | new sections | make content type | outcome                    |
      | Ada Admin   | true         | true              | succeeds with status 201   |
      | Olive Owner | false        | true              | succeeds with status 201   |
      | Ed Editor   | false        | false             | is refused with status 403 |

  Scenario: The generated template starts each page on a new page, under its title
    Given the project has a flexible content type "Report"
    And "Ada Admin" has created a "Report" entry with:
      """
      {
        "title": "Q3",
        "pages": [
          { "_block": "text", "title": "Background",
            "body": { "type": "doc", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "It began." }] }] } },
          { "_block": "key_facts", "title": "Numbers", "facts": [{ "item": "Budget", "detail": "1M" }] }
        ]
      }
      """
    When "Ada Admin" exports the entry "Q3" to PDF and the export finishes
    Then in the PDF, new pages start with the headings "Background, Numbers"
    And the PDF shows "It began."
    And the PDF has no heading "Text"
