Feature: Finding entries
  The project's Entries tab lists its entries, the most recently changed first, a page at a
  time. Filters narrow the list down to one or more content types, a stage, your own entries,
  or entries containing some text: in their title or in any of their text fields (single-line
  and multi-line text, rich text and tables, also inside groups, global fields and pages, and
  their translations). An entry found in one of its fields shows which one, and the words
  around the text found.

  Background:
    Given a project "Launch" with members:
      | name             | role        |
      | Olive Owner      | owner       |
      | Cora Contributor | contributor |
      | Eddie Editor     | editor      |
      | Sam Subscriber   | subscriber  |
    And the project has a content type "Brief" with fields:
      | uid   | name  | type | required |
      | title | Title | text | yes      |
    And the project has a content type "Note" with fields:
      | uid   | name  | type | required |
      | title | Title | text | yes      |
    And "Cora Contributor" has created a "Brief" entry titled "Alpha plan"
    And "Eddie Editor" has created a "Brief" entry titled "Beta (draft)"
    And "Cora Contributor" has created a "Note" entry titled "Meeting notes"

  Scenario: The list shows the most recently changed entries first
    When "Sam Subscriber" lists the entries
    Then the entries listed are:
      | title         | content type | stage | created by       | can edit |
      | Meeting notes | Note         | Draft | Cora Contributor | no       |
      | Beta (draft)  | Brief        | Draft | Eddie Editor     | no       |
      | Alpha plan    | Brief        | Draft | Cora Contributor | no       |
    And the list counts 3 entries in all

  Scenario: Saving an entry brings it to the top
    When "Cora Contributor" saves the entry "Alpha plan" with:
      """
      { "title": "Alpha plan v2" }
      """
    And "Cora Contributor" lists the entries
    Then the entries listed are:
      | title         | can edit |
      | Alpha plan v2 | yes      |
      | Meeting notes | yes      |
      | Beta (draft)  | no       |

  Scenario: Filtering by content type
    When "Sam Subscriber" lists the entries with the filters:
      | content type | Brief |
    Then the entries listed are:
      | title        | content type |
      | Beta (draft) | Brief        |
      | Alpha plan   | Brief        |

  Scenario: Filtering by several content types
    When "Sam Subscriber" lists the entries with the filters:
      | content type | Brief, Note |
    Then the list counts 3 entries in all

  Scenario: Filtering by stage
    Given "Cora Contributor" has created a "Brief" entry titled "Gamma"
    And the entry "Alpha plan" has reached the "in review" stage
    When "Sam Subscriber" lists the entries with the filters:
      | stage | in review |
    Then the entries listed are:
      | title      | stage     |
      | Alpha plan | In review |

  Scenario: Only my entries
    When "Cora Contributor" lists the entries with the filters:
      | only mine | yes |
    Then the entries listed are:
      | title         |
      | Meeting notes |
      | Alpha plan    |

  Scenario Outline: Searching titles, whatever their case and punctuation
    When "Sam Subscriber" lists the entries with the filters:
      | search | <text> |
    Then the list counts <found> entries in all

    Examples:
      | text   | found |
      | PLAN   | 1     |
      | A      | 2     |
      | (draft | 1     |
      | .*     | 0     |

  Scenario: Filters combine
    When "Sam Subscriber" lists the entries with the filters:
      | content type | Brief |
      | search       | plan  |
      | stage        | draft |
    Then the entries listed are:
      | title      |
      | Alpha plan |

  Scenario: The list comes a page at a time
    Given "Cora Contributor" has created 30 "Note" entries
    When "Sam Subscriber" lists the entries
    Then the list shows 25 entries
    And the list counts 33 entries in all
    When "Sam Subscriber" lists the entries with the filters:
      | page size   | 10 |
      | starting at | 10 |
    Then the list shows 10 entries
    And the entries listed are:
      | title   |
      | Note 20 |
      | Note 19 |
      | Note 18 |
      | Note 17 |
      | Note 16 |
      | Note 15 |
      | Note 14 |
      | Note 13 |
      | Note 12 |
      | Note 11 |

  Scenario Outline: A page shows from 1 to 1,000 entries
    When "Sam Subscriber" lists the entries with the filters:
      | page size | <size> |
    Then the request <outcome>

    Examples:
      | size | outcome                       |
      | 1    | succeeds                      |
      | 1000 | succeeds                      |
      | 1001 | is refused with status 400    |
      | 0    | is refused with status 400    |

  Scenario: People outside the project can't list its entries
    Given a user "Uma Outsider"
    When "Uma Outsider" lists the entries
    Then the request is refused with status 404

  Scenario: Searching finds text in an entry's fields, and shows where
    Given the project has a content type "Report" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "summary", "displayName": "Summary", "type": "multiline" },
        { "uid": "body", "displayName": "Body", "type": "rich_text" },
        { "uid": "costs", "displayName": "Costs", "type": "table" },
        { "uid": "contacts", "displayName": "Contacts", "type": "group", "multiple": true, "fields": [
          { "uid": "name", "displayName": "Name", "type": "text" }
        ] },
        { "uid": "budget", "displayName": "Budget", "type": "number" }
      ]
      """
    And "Cora Contributor" has created a "Report" entry with:
      """
      {
        "title": "Harbour survey",
        "summary": "Divers inspected the north pier in March.",
        "body": { "type": "doc", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "Rust was found on the crane rails." }] }] },
        "costs": { "header": ["Item", "Cost"], "rows": [["Scaffolding", "4000"]] },
        "contacts": [{ "name": "Grace Hopper" }],
        "budget": 2024
      }
      """
    When "Sam Subscriber" lists the entries with the filters:
      | search | <text> |
    Then the entries listed are:
      | title          | found in   | excerpt                                   |
      | Harbour survey | <found in> | <excerpt>                                 |

    Examples:
      | text        | found in        | excerpt                                   |
      | north PIER  | Summary         | Divers inspected the north pier in March. |
      | crane rails | Body            | Rust was found on the crane rails.        |
      | scaffold    | Costs           | Item Cost Scaffolding 4000                |
      | hopper      | Contacts › Name | Grace Hopper                              |
      | harbour     |                 |                                           |

  Scenario: Numbers, choices and other values that aren't text aren't searched
    Given the project has a content type "Report" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "budget", "displayName": "Budget", "type": "number" }
      ]
      """
    And "Cora Contributor" has created a "Report" entry with:
      """
      { "title": "Harbour survey", "budget": 2024 }
      """
    When "Sam Subscriber" lists the entries with the filters:
      | search | 2024 |
    Then the list counts 0 entries in all

  Scenario: Searching finds text in translations too
    Given the project's languages are set to:
      | code  | name    | fallback |
      | en-us | English |          |
      | fr-fr | French  |          |
    And the project has a content type "Notice" with fields:
      | uid     | name    | type      | required | localized |
      | title   | Title   | text      | yes      | yes       |
      | summary | Summary | multiline |          | yes       |
    And "Cora Contributor" has created a "Notice" entry titled "Closed for repairs"
    And "Cora Contributor" has translated the entry "Closed for repairs" into "fr-fr" with:
      """
      { "summary": "Fermé pour travaux" }
      """
    When "Sam Subscriber" lists the entries with the filters:
      | search | travaux |
    Then the entries listed are:
      | title              | found in        | excerpt            |
      | Closed for repairs | Summary (fr-fr) | Fermé pour travaux |

  Scenario: Search follows changes to the entry and its content type
    Given the project has a content type "Report" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "summary", "displayName": "Summary", "type": "multiline" }
      ]
      """
    And "Cora Contributor" has created a "Report" entry with:
      """
      { "title": "Harbour survey", "summary": "The north pier needs work." }
      """
    When "Olive Owner" saves the content type "Report" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "summary", "displayName": "Findings", "type": "multiline" }
      ]
      """
    And "Sam Subscriber" lists the entries with the filters:
      | search | north pier |
    Then the entries listed are:
      | title          | found in | excerpt                    |
      | Harbour survey | Findings | The north pier needs work. |
    When "Cora Contributor" saves the entry "Harbour survey" with:
      """
      { "title": "Harbour survey", "summary": "All repaired." }
      """
    And "Sam Subscriber" lists the entries with the filters:
      | search | north pier |
    Then the list counts 0 entries in all
    When "Olive Owner" saves the content type "Report" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true }
      ]
      """
    And "Olive Owner" confirms the changes
    And "Sam Subscriber" lists the entries with the filters:
      | search | repaired |
    Then the list counts 0 entries in all

  Scenario: Entries in the Trash aren't found
    Given the project has a content type "Report" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "summary", "displayName": "Summary", "type": "multiline" }
      ]
      """
    And "Cora Contributor" has created a "Report" entry with:
      """
      { "title": "Harbour survey", "summary": "The north pier needs work." }
      """
    When "Olive Owner" sends DELETE "/api/projects/{project}/entries/{entry:Harbour survey}"
    And "Sam Subscriber" lists the entries with the filters:
      | search | north pier |
    Then the list counts 0 entries in all
