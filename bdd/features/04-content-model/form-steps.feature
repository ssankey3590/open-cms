Feature: Form steps
  A long entry form is easier to fill in when it's split into steps, each a page with a title.
  Steps hold top-level fields. The layout always stays in step with the schema: fields that
  aren't in the schema are dropped from it, and fields no step names go into the last step.

  Background:
    Given a project "Website" with members:
      | name        | role  |
      | Olive Owner | owner |

  Scenario: Without steps the form is a single page
    Given the project has a content type "Page" with fields:
      | uid   | name  | type | required |
      | title | Title | text | yes      |
    Then the content type "Page" has a single-page form

  Scenario: Fields no step names go into the last step
    When "Olive Owner" creates a content type titled "Report" with:
      """
      {
        "schema": [
          { "uid": "title", "displayName": "Title", "type": "text", "required": true },
          { "uid": "summary", "displayName": "Summary", "type": "multiline" },
          { "uid": "budget", "displayName": "Budget", "type": "number" },
          { "uid": "notes", "displayName": "Notes", "type": "multiline" }
        ],
        "formLayout": { "steps": [
          { "title": "Basics", "fields": ["title", "summary"] },
          { "title": "Money", "fields": ["budget"] }
        ] }
      }
      """
    Then the request succeeds with status 201
    And the content type "Report" has the form steps:
      | title  | fields        |
      | Basics | title, summary |
      | Money  | budget, notes  |

  Scenario: Unknown and repeated fields are dropped from the steps
    When "Olive Owner" creates a content type titled "Report" with:
      """
      {
        "schema": [
          { "uid": "title", "displayName": "Title", "type": "text", "required": true },
          { "uid": "summary", "displayName": "Summary", "type": "multiline" }
        ],
        "formLayout": { "steps": [
          { "title": "Basics", "fields": ["title", "ghost", "title"] },
          { "title": "More", "fields": ["summary", "title"] }
        ] }
      }
      """
    Then the request succeeds with status 201
    And the content type "Report" has the form steps:
      | title  | fields  |
      | Basics | title   |
      | More   | summary |

  Scenario: Every step needs a title
    When "Olive Owner" creates a content type titled "Report" with:
      """
      { "formLayout": { "steps": [{ "title": "", "fields": ["title"] }] } }
      """
    Then the form steps are refused because "Step 1 needs a title"

  Scenario: Every step needs a field
    When "Olive Owner" creates a content type titled "Report" with:
      """
      { "formLayout": { "steps": [{ "title": "Empty", "fields": [] }, { "title": "Rest", "fields": ["title"] }] } }
      """
    Then the form steps are refused because "Step 1 has no fields"

  Scenario: A form has at most 20 steps
    When "Olive Owner" creates a content type titled "Report" with:
      """
      { "formLayout": { "steps": [
        { "title": "1", "fields": [] }, { "title": "2", "fields": [] }, { "title": "3", "fields": [] }, { "title": "4", "fields": [] },
        { "title": "5", "fields": [] }, { "title": "6", "fields": [] }, { "title": "7", "fields": [] }, { "title": "8", "fields": [] },
        { "title": "9", "fields": [] }, { "title": "10", "fields": [] }, { "title": "11", "fields": [] }, { "title": "12", "fields": [] },
        { "title": "13", "fields": [] }, { "title": "14", "fields": [] }, { "title": "15", "fields": [] }, { "title": "16", "fields": [] },
        { "title": "17", "fields": [] }, { "title": "18", "fields": [] }, { "title": "19", "fields": [] }, { "title": "20", "fields": [] },
        { "title": "21", "fields": ["title"] }
      ] } }
      """
    Then the form steps are refused because "A form can have at most 20 steps"

  Scenario: Schema changes keep the steps, minus removed fields and with new fields last
    Given "Olive Owner" creates a content type titled "Report" with:
      """
      {
        "schema": [
          { "uid": "title", "displayName": "Title", "type": "text", "required": true },
          { "uid": "summary", "displayName": "Summary", "type": "multiline" },
          { "uid": "budget", "displayName": "Budget", "type": "number" }
        ],
        "formLayout": { "steps": [
          { "title": "Basics", "fields": ["title", "summary"] },
          { "title": "Money", "fields": ["budget"] }
        ] }
      }
      """
    When "Olive Owner" saves the content type "Report" with:
      """
      {
        "schema": [
          { "uid": "title", "displayName": "Title", "type": "text", "required": true },
          { "uid": "budget", "displayName": "Budget", "type": "number" },
          { "uid": "risks", "displayName": "Risks", "type": "multiline" }
        ],
        "acknowledgeBreakingChanges": true
      }
      """
    Then the request succeeds
    And the content type "Report" has the form steps:
      | title  | fields        |
      | Basics | title         |
      | Money  | budget, risks |

  Scenario: A save can change the steps
    Given "Olive Owner" creates a content type titled "Report" with:
      """
      {
        "schema": [
          { "uid": "title", "displayName": "Title", "type": "text", "required": true },
          { "uid": "summary", "displayName": "Summary", "type": "multiline" }
        ],
        "formLayout": { "steps": [{ "title": "Basics", "fields": ["title", "summary"] }] }
      }
      """
    When "Olive Owner" saves the content type "Report" with:
      """
      { "formLayout": { "steps": [] } }
      """
    Then the request succeeds
    And the content type "Report" has a single-page form
