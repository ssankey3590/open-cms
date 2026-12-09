Feature: Removing fields from the document templates
  Entries keep a removed field's values, hidden, and a document template that prints the
  field would go on printing them, where nobody can edit them any more. So when a save
  removes fields that the content type's templates print, the confirmation names them, with
  how many entries hold a value there, and can take them out of those templates in the same
  save: the blocks that print them, the placeholders in other text, table columns and rows,
  and the heading just before a removed block that names the field.

  Background:
    Given a project "Website" with members:
      | name        | role  |
      | Olive Owner | owner |
      | Adam Admin  | admin |
    And the project has a content type "Page" with fields:
      | uid    | name   | type      | required |
      | title  | Title  | text      | yes      |
      | body   | Body   | multiline |          |
      | rating | Rating | number    |          |
      | notes  | Notes  | text      |          |
    And the project has a document template "Press kit" for "Page" with layout:
      """
      [
        { "type": "heading", "level": 1, "text": "{{title}}" },
        { "type": "heading", "level": 2, "text": "Body" },
        { "type": "text", "text": "{{body}}" },
        { "type": "text", "text": "Rated {{rating}} by {{title}}" }
      ]
      """
    And the project has a document template "Short" for "Page" with layout:
      """
      [{ "type": "heading", "level": 1, "text": "{{title}}" }]
      """
    And "Olive Owner" has created a "Page" entry with:
      """
      { "title": "Home", "body": "Welcome" }
      """

  Scenario: The confirmation names the removed fields the templates print, and how many entries hold a value
    When "Olive Owner" saves the content type "Page" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "notes", "displayName": "Notes", "type": "text" }
      ]
      """
    Then the save asks to confirm these changes:
      | field  | change                                                  |
      | Body   | Removed (uid "body"). Existing values will be hidden.   |
      | Rating | Removed (uid "rating"). Existing values will be hidden. |
    And the response contains:
      """
      { "details": { "templateFields": [
        { "field": ["body"], "path": "Body", "entriesWithValue": 1, "templates": [{ "name": "Press kit" }] },
        { "field": ["rating"], "path": "Rating", "entriesWithValue": 0, "templates": [{ "name": "Press kit" }] }
      ] } }
      """

  Scenario: Confirming with "also remove them from the templates" takes them out
    When "Olive Owner" saves the content type "Page" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "notes", "displayName": "Notes", "type": "text" }
      ]
      """
    And "Olive Owner" confirms the changes and removes the fields from the templates
    Then the request succeeds
    And the content type "Page" is at version 2
    When "Olive Owner" opens the template "Press kit"
    Then the response contains:
      """
      { "version": 3, "layout": [
        { "type": "heading", "level": 1, "text": "{{title}}" },
        { "type": "text", "text": "Rated by {{title}}" }
      ] }
      """
    When "Olive Owner" opens the template "Short"
    Then the response contains:
      """
      { "version": 2 }
      """
    And the entry "Home" holds exactly:
      """
      { "title": "Home", "body": "Welcome" }
      """

  Scenario: Confirming without it leaves the templates as they were
    When "Olive Owner" saves the content type "Page" with schema:
      """
      [{ "uid": "title", "displayName": "Title", "type": "text", "required": true }]
      """
    And "Olive Owner" confirms the changes
    Then the request succeeds
    When "Olive Owner" opens the template "Press kit"
    Then the response contains:
      """
      { "version": 2 }
      """
    And the response's "layout" has 4 items

  Scenario: A removed field no template prints isn't offered
    When "Olive Owner" saves the content type "Page" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "body", "displayName": "Body", "type": "multiline" },
        { "uid": "rating", "displayName": "Rating", "type": "number" }
      ]
      """
    Then the save asks to confirm these changes:
      | field | change                                                 |
      | Notes | Removed (uid "notes"). Existing values will be hidden. |
    And the response's "details.templateFields" has 0 items

  Scenario: Taking fields out of templates needs the right to manage templates
    Given "Olive Owner" has revoked "Manage document templates" from the "admin" role
    When "Adam Admin" saves the content type "Page" with schema:
      """
      [{ "uid": "title", "displayName": "Title", "type": "text", "required": true }]
      """
    And "Adam Admin" confirms the changes and removes the fields from the templates
    Then the request is refused with status 403
    And the content type "Page" is at version 1
