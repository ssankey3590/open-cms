Feature: Copying and pasting fields
  In the builder, a field can be copied (with everything in it) and pasted into any list of
  fields: in the same content type, another one, a global field or a team section. The copy is
  fitted to where it goes, and refused where the schema wouldn't allow it, so a paste never makes
  a schema that can't be saved. Only the field is copied, never entries' values.

  Background:
    Given the builder is editing a content type with fields:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true, "localized": true },
        { "uid": "contact", "displayName": "Contact", "type": "group", "multiple": true, "required": true, "printAs": "table", "fields": [
          { "uid": "name", "displayName": "Name", "type": "text" }
        ] },
        { "uid": "sections", "displayName": "Sections", "type": "blocks", "blocks": [
          { "uid": "hero", "displayName": "Hero", "type": "group", "titleField": "heading", "fields": [
            { "uid": "heading", "displayName": "Heading", "type": "text" }
          ] }
        ] }
      ]
      """

  Scenario: A copy pasted beside its original gets " (copy)" and a uid of its own
    Given the field "Title" has been copied
    When the copied field is pasted at the top level after "Title"
    Then the pasted field is:
      """
      { "uid": "title_copy", "displayName": "Title (copy)", "type": "text", "required": true, "localized": true }
      """
    And the fields at the top level are:
      | name         | uid        |
      | Title        | title      |
      | Title (copy) | title_copy |
      | Contact      | contact    |
      | Sections     | sections   |
    And the copied field and the rest of the schema are unchanged

  Scenario: Pasting again makes another unique uid
    Given the field "Title" has been copied
    When the copied field is pasted at the top level
    And the copied field is pasted at the top level again
    Then the pasted field is:
      """
      { "uid": "title_copy_2", "displayName": "Title (copy)", "type": "text", "required": true, "localized": true }
      """

  Scenario: A uid of its own is kept, made unique where it's taken
    Given this field has been copied elsewhere:
      """
      { "uid": "headline", "displayName": "Title", "type": "text" }
      """
    When the copied field is pasted at the top level
    Then the pasted field is:
      """
      { "uid": "headline", "displayName": "Title (copy)", "type": "text" }
      """

  Scenario: A group comes with its fields, and is unchanged where nothing clashes
    Given the field "Contact" has been copied
    When the copied field is pasted into "Contact"
    Then the pasted field is:
      """
      { "uid": "contact", "displayName": "Contact", "type": "group", "multiple": true, "required": true, "printAs": "table", "fields": [
        { "uid": "name", "displayName": "Name", "type": "text" }
      ] }
      """
    And the fields in "Contact" are:
      | name    | uid     |
      | Name    | name    |
      | Contact | contact |
    And the schema with the paste passes the save checks

  Scenario: A group pasted into modular blocks becomes a block type
    Given the field "Contact" has been copied
    When the copied field is pasted into "Sections"
    Then the pasted field is:
      """
      { "uid": "contact", "displayName": "Contact", "type": "group", "fields": [{ "uid": "name", "displayName": "Name", "type": "text" }] }
      """
    And the fields in "Sections" are:
      | name    | uid     |
      | Hero    | hero    |
      | Contact | contact |
    And the schema with the paste passes the save checks

  Scenario: A block type pasted outside modular blocks becomes a group
    Given the field "Sections › Hero" has been copied
    When the copied field is pasted at the top level
    Then the pasted field is:
      """
      { "uid": "hero", "displayName": "Hero", "type": "group", "fields": [{ "uid": "heading", "displayName": "Heading", "type": "text" }] }
      """
    And the schema with the paste passes the save checks

  Scenario: A block type pasted beside itself keeps its title field
    Given the field "Sections › Hero" has been copied
    When the copied field is pasted into "Sections"
    Then the pasted field is:
      """
      { "uid": "hero_copy", "displayName": "Hero (copy)", "type": "group", "titleField": "heading", "fields": [{ "uid": "heading", "displayName": "Heading", "type": "text" }] }
      """

  Scenario: Translatable stays only at the top level of a content type or global field
    Given the field "Title" has been copied
    When the copied field is pasted into "Contact"
    Then the pasted field is:
      """
      { "uid": "title", "displayName": "Title", "type": "text", "required": true }
      """
    Given the builder is editing a global field with fields:
      """
      [{ "uid": "street", "displayName": "Street", "type": "text" }]
      """
    And this field has been copied elsewhere:
      """
      { "uid": "title", "displayName": "Title", "type": "text", "localized": true }
      """
    When the copied field is pasted at the top level
    Then the pasted field is:
      """
      { "uid": "title", "displayName": "Title", "type": "text", "localized": true }
      """
    Given the builder is editing a team section with fields:
      """
      [{ "uid": "body", "displayName": "Body", "type": "rich_text" }]
      """
    And this field has been copied elsewhere:
      """
      { "uid": "title", "displayName": "Title", "type": "text", "localized": true }
      """
    When the copied field is pasted at the top level
    Then the pasted field is:
      """
      { "uid": "title", "displayName": "Title", "type": "text" }
      """

  Scenario Outline: Pastes the content type wouldn't allow there are refused
    Given this field has been copied elsewhere:
      """
      <field>
      """
    When the copied field is pasted into "<into>"
    Then the paste is refused: "<reason>"

    Examples:
      | field                                                                                                                                                                                   | into            | reason                                                        |
      | { "uid": "note", "displayName": "Note", "type": "text" }                                                                                                                                | Title           | Fields can only be pasted into a group or modular blocks      |
      | { "uid": "note", "displayName": "Note", "type": "text" }                                                                                                                                | Sections        | Only a group or a block type can be pasted as a block type    |
      | { "uid": "more", "displayName": "More", "type": "blocks", "blocks": [{ "uid": "a", "displayName": "A", "type": "group", "fields": [{ "uid": "x", "displayName": "X", "type": "text" }] }] } | Sections › Hero | A block can’t contain another modular blocks field            |
      | { "uid": "pages", "displayName": "Pages", "type": "blocks", "library": true, "blocks": [] }                                                                                             | Contact         | Only a top-level field can use the team’s sections            |

  Scenario Outline: A list that numbers its items is pasted only where its Auto IDs can stay
    Given this field has been copied elsewhere:
      """
      { "uid": "plan", "displayName": "Plan", "type": "group", "fields": [
        { "uid": "tasks", "displayName": "Tasks", "type": "group", "multiple": true, "fields": [
          { "uid": "id", "displayName": "ID", "type": "auto_id", "options": { "prefix": "T-", "digits": 2 } },
          { "uid": "name", "displayName": "Name", "type": "text" }
        ] }
      ] }
      """
    When the copied field is pasted into "<into>"
    Then the paste is refused: "A list with Auto IDs can’t go inside another list or modular blocks"

    Examples:
      | into            |
      | Contact         |
      | Sections        |
      | Sections › Hero |

  Scenario: A list that numbers its items is pasted at the top level
    Given this field has been copied elsewhere:
      """
      { "uid": "tasks", "displayName": "Tasks", "type": "group", "multiple": true, "fields": [
        { "uid": "id", "displayName": "ID", "type": "auto_id", "options": { "prefix": "T-", "digits": 2 } },
        { "uid": "name", "displayName": "Name", "type": "text" }
      ] }
      """
    When the copied field is pasted at the top level
    Then the schema with the paste passes the save checks

  Scenario: A field that uses the team's sections is never pasted into, and only once
    Given the builder is editing a content type with fields:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "pages", "displayName": "Pages", "type": "blocks", "library": true, "blocks": [] }
      ]
      """
    And this field has been copied elsewhere:
      """
      { "uid": "extra", "displayName": "Extra", "type": "group", "fields": [{ "uid": "x", "displayName": "X", "type": "text" }] }
      """
    When the copied field is pasted into "Pages"
    Then the paste is refused: "The block types of this field are the team’s sections"
    Given the field "Pages" has been copied
    When the copied field is pasted at the top level
    Then the paste is refused: "Only one field can use the team’s sections"

  Scenario Outline: Global fields and team sections refuse what they can't hold
    Given the builder is editing a <kind> with fields:
      """
      [{ "uid": "name", "displayName": "Name", "type": "text" }]
      """
    And this field has been copied elsewhere:
      """
      <field>
      """
    When the copied field is pasted at the top level
    Then the paste is refused: "<reason>"

    Examples:
      | kind         | field                                                                                                                                                                                   | reason                                                                                |
      | global field | { "uid": "home", "displayName": "Home", "type": "global_field", "globalFieldUid": "address" }                                                                                           | A global field can’t contain a global field                                           |
      | global field | { "uid": "more", "displayName": "More", "type": "blocks", "blocks": [{ "uid": "a", "displayName": "A", "type": "group", "fields": [{ "uid": "x", "displayName": "X", "type": "text" }] }] } | A global field can’t contain a modular blocks field                                   |
      | team section | { "uid": "meta", "displayName": "Meta", "type": "group", "fields": [{ "uid": "author", "displayName": "Author", "type": "reference", "refTo": ["person"] }] }                           | A section is shared by the team’s projects, so it can’t link to one project’s entries |
      | team section | { "uid": "home", "displayName": "Home", "type": "global_field", "globalFieldUid": "address" }                                                                                           | A section can’t contain a global field                                                |
      | team section | { "uid": "tasks", "displayName": "Tasks", "type": "group", "multiple": true, "fields": [{ "uid": "id", "displayName": "ID", "type": "auto_id", "options": { "prefix": "T-" } }] }         | Auto ID fields belong to a content type                                               |
