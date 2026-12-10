Feature: Removing fields from the document templates
  Entries keep a removed field's values, hidden, and a document template that prints the
  field would go on printing them, where nobody can edit them any more. So when a save
  removes fields that the content type's templates print, the confirmation names them, with
  how many entries hold a value there, and can take them out of those templates in the same
  save: the blocks that print them, the placeholders in other text, table columns and rows,
  and the heading just before a removed block that names the field. Updating content types to a
  reusable block's latest version and saving a global field can remove fields too, so their
  confirmations offer the same for each content type they change.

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

  Scenario: Updating content types to a reusable block's latest version offers it too
    Given the project has a reusable block "Quote" with fields:
      """
      [
        { "uid": "text", "displayName": "Text", "type": "text" },
        { "uid": "author", "displayName": "Author", "type": "text" }
      ]
      """
    And the project has a content type "Article" with the reusable block "Quote" as a block type
    And the project has a document template "Article kit" for "Article" with layout:
      """
      [
        { "type": "heading", "level": 1, "text": "{{title}}" },
        { "type": "repeat", "path": "body", "alias": "b", "children": [
          { "type": "text", "text": "{{b.text}}" },
          { "type": "text", "text": "{{b.author}}" }
        ] }
      ]
      """
    And "Olive Owner" has created a "Article" entry with:
      """
      { "title": "Launch", "body": [{ "_block": "quote", "text": "We did it", "author": "Ann" }] }
      """
    And "Olive Owner" has saved the reusable block "Quote" with fields:
      """
      [{ "uid": "text", "displayName": "Text", "type": "text" }]
      """
    When "Olive Owner" updates "Article" to the latest version of the reusable block "Quote"
    Then the save asks to confirm these changes:
      | field                           | change                                                  |
      | Article › Body › Quote › Author | Removed (uid "author"). Existing values will be hidden. |
    And the response contains:
      """
      { "details": { "templateFields": [{
        "contentType": { "uid": "article", "title": "Article" }, "field": ["body", "quote", "author"],
        "path": "Article › Body › Quote › Author", "entriesWithValue": 1, "templates": [{ "name": "Article kit" }]
      }] } }
      """
    When "Olive Owner" confirms the update and removes the fields from the templates
    Then the request succeeds
    And the content type "Article" is at version 2
    When "Olive Owner" opens the template "Article kit"
    Then the response contains:
      """
      { "version": 3, "layout": [
        { "type": "heading", "level": 1, "text": "{{title}}" },
        { "type": "repeat", "path": "body", "alias": "b", "children": [{ "type": "text", "text": "{{b.text}}" }] }
      ] }
      """
    And the response's "layout.1.children" has 1 items

  Scenario: Saving a global field offers it for every content type using it
    Given the project has a global field "Contact" with schema:
      """
      [
        { "uid": "name", "displayName": "Name", "type": "text" },
        { "uid": "phone", "displayName": "Phone", "type": "text" }
      ]
      """
    And the project has a content type "Person" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "contact", "displayName": "Contact", "type": "global_field", "globalFieldUid": "contact" }
      ]
      """
    And the project has a document template "Card" for "Person" with layout:
      """
      [
        { "type": "heading", "level": 1, "text": "{{title}}" },
        { "type": "text", "text": "{{contact.name}}" },
        { "type": "text", "text": "{{contact.phone}}" }
      ]
      """
    And "Olive Owner" has created a "Person" entry with:
      """
      { "title": "Ann", "contact": { "name": "Ann Lee", "phone": "555 0100" } }
      """
    When "Olive Owner" saves the global field "Contact" with schema:
      """
      [{ "uid": "name", "displayName": "Name", "type": "text" }]
      """
    Then the save asks to confirm these changes:
      | field | change                                                 |
      | Phone | Removed (uid "phone"). Existing values will be hidden. |
    And the response contains:
      """
      { "details": { "templateFields": [{
        "contentType": { "uid": "person", "title": "Person" }, "field": ["contact", "phone"],
        "path": "Person › Contact › Phone", "entriesWithValue": 1, "templates": [{ "name": "Card" }]
      }] } }
      """
    When "Olive Owner" confirms the changes and removes the fields from the templates
    Then the request succeeds
    And the content type "Person" is at version 2
    When "Olive Owner" opens the template "Card"
    Then the response contains:
      """
      { "version": 3, "layout": [
        { "type": "heading", "level": 1, "text": "{{title}}" },
        { "type": "text", "text": "{{contact.name}}" }
      ] }
      """
    And the response's "layout" has 2 items

  Scenario: Updating to a reusable block's version or saving a global field takes nothing out without the right to manage templates
    Given "Olive Owner" has revoked "Manage document templates" from the "admin" role
    And the project has a reusable block "Quote" with fields:
      """
      [{ "uid": "text", "displayName": "Text", "type": "text" }, { "uid": "author", "displayName": "Author", "type": "text" }]
      """
    And the project has a content type "Article" with the reusable block "Quote" as a block type
    And "Olive Owner" has saved the reusable block "Quote" with fields:
      """
      [{ "uid": "text", "displayName": "Text", "type": "text" }]
      """
    And the project has a global field "Contact" with schema:
      """
      [{ "uid": "name", "displayName": "Name", "type": "text" }, { "uid": "phone", "displayName": "Phone", "type": "text" }]
      """
    When "Adam Admin" updates "Article" to the latest version of the reusable block "Quote"
    Then the response's "details.templateFields" has 0 items
    When "Adam Admin" confirms the update and removes the fields from the templates
    Then the request is refused with status 403
    And the content type "Article" is at version 1
    When "Adam Admin" saves the global field "Contact" with schema:
      """
      [{ "uid": "name", "displayName": "Name", "type": "text" }]
      """
    And "Adam Admin" confirms the changes and removes the fields from the templates
    Then the request is refused with status 403
