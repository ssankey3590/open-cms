Feature: Modular blocks
  A modular blocks field is a list of sections, each of one of the field's block types (a hero,
  a quote, an image and text…). Each block is checked against its own block type. A block of a
  type that was later removed stays in drafts, so nothing is lost, but has to go before the entry
  is reviewed or published.

  Background:
    Given a project "Website" with members:
      | name        | role  |
      | Olive Owner | owner |
    And the project has a content type "Page" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "sections", "displayName": "Sections", "type": "blocks", "required": true, "blocks": [
          { "uid": "hero", "displayName": "Hero", "type": "group", "titleField": "heading", "fields": [
            { "uid": "heading", "displayName": "Heading", "type": "text", "required": true }
          ] },
          { "uid": "quote", "displayName": "Quote", "type": "group", "fields": [
            { "uid": "text", "displayName": "Text", "type": "multiline" },
            { "uid": "stars", "displayName": "Stars", "type": "number" }
          ] }
        ] }
      ]
      """

  Scenario: Blocks of different types in one list
    When "Olive Owner" saves a new "Page" entry with:
      """
      { "title": "Home", "sections": [{ "_block": "hero", "heading": "Welcome" }, { "_block": "quote", "text": "Lovely", "stars": 5 }] }
      """
    Then the request succeeds with status 201
    And the entry "Home" holds exactly:
      """
      { "title": "Home", "sections": [{ "_block": "hero", "heading": "Welcome" }, { "_block": "quote", "text": "Lovely", "stars": 5 }] }
      """

  Scenario: Each block is checked against its own block type
    When "Olive Owner" saves a new "Page" entry with:
      """
      { "title": "Home", "sections": [{ "_block": "quote", "stars": "five" }, { "_block": "Banner!" }, { "heading": "No type" }] }
      """
    Then the entry's values are refused with:
      | field            | message            |
      | sections.0.stars | Enter a number     |
      | sections.1       | Unknown block type |
      | sections.2       | Unknown block type |

  Scenario: Required fields of blocks and a required blocks field are checked for review
    Given "Olive Owner" has created a "Page" entry with:
      """
      { "title": "Empty" }
      """
    And "Olive Owner" has created a "Page" entry with:
      """
      { "title": "Headless", "sections": [{ "_block": "hero" }] }
      """
    When "Olive Owner" moves the entry "Empty" to "in review"
    Then the entry's values are refused with:
      | field    | message              |
      | sections | Add at least one block |
    When "Olive Owner" moves the entry "Headless" to "in review"
    Then the entry's values are refused with:
      | field              | message  |
      | sections.0.heading | Required |

  Scenario: Blocks of a removed block type stay in drafts but must go before review
    Given "Olive Owner" has created a "Page" entry with:
      """
      { "title": "Home", "sections": [{ "_block": "hero", "heading": "Welcome" }, { "_block": "quote", "text": "Hi" }] }
      """
    When "Olive Owner" saves the content type "Page" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "sections", "displayName": "Sections", "type": "blocks", "required": true, "blocks": [
          { "uid": "hero", "displayName": "Hero", "type": "group", "titleField": "heading", "fields": [
            { "uid": "heading", "displayName": "Heading", "type": "text", "required": true }
          ] }
        ] }
      ]
      """
    Then the save asks to confirm these changes:
      | field    | change                                                                                                                                      |
      | Sections | Block type "Quote" removed (uid "quote"). Existing blocks of that type are kept in drafts, but must be removed before review or publishing. |
    When "Olive Owner" confirms the changes
    And "Olive Owner" saves the entry "Home" with:
      """
      { "title": "Home page", "sections": [{ "_block": "hero", "heading": "Welcome" }, { "_block": "quote", "text": "Hi" }] }
      """
    Then the request succeeds
    And the entry "Home page" holds:
      """
      { "sections": [{ "_block": "hero", "heading": "Welcome" }, { "_block": "quote", "text": "Hi" }] }
      """
    When "Olive Owner" moves the entry "Home page" to "in review"
    Then the entry's values are refused with:
      | field      | message                                            |
      | sections.1 | This block type no longer exists; remove the block |

  Scenario: A draft can't add a block of a type the content type doesn't have
    Given "Olive Owner" has created a "Page" entry with:
      """
      { "title": "Home", "sections": [{ "_block": "hero", "heading": "Welcome" }] }
      """
    When "Olive Owner" saves the entry "Home" with:
      """
      { "title": "Home", "sections": [{ "_block": "hero", "heading": "Welcome" }, { "_block": "banner", "text": "Sale" }] }
      """
    Then the entry's values are refused with:
      | field      | message            |
      | sections.1 | Unknown block type |

  Scenario: A blocks field needs distinct block types, each with fields
    When "Olive Owner" creates a content type titled "Landing" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "none", "displayName": "None", "type": "blocks", "blocks": [] },
        { "uid": "parts", "displayName": "Parts", "type": "blocks", "blocks": [
          { "uid": "intro", "displayName": "Intro", "type": "group", "fields": [] },
          { "uid": "intro", "displayName": "Intro again", "type": "group", "titleField": "missing", "fields": [
            { "uid": "text", "displayName": "Text", "type": "text" }
          ] }
        ] }
      ]
      """
    Then the schema is refused with the issues:
      | path                    | message                                   |
      | 1.blocks                | Add at least one block type               |
      | 2.blocks.0.fields       | Add at least one field to the block       |
      | 2.blocks.1.uid          | Another block type here already uses "intro" |
      | 2.blocks.1.titleField   | There's no field "missing" in this block  |

  Scenario: No modular blocks inside a block
    When "Olive Owner" creates a content type titled "Landing" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "parts", "displayName": "Parts", "type": "blocks", "blocks": [
          { "uid": "column", "displayName": "Column", "type": "group", "fields": [
            { "uid": "inner", "displayName": "Inner", "type": "blocks", "blocks": [
              { "uid": "text", "displayName": "Text", "type": "group", "fields": [{ "uid": "body", "displayName": "Body", "type": "text" }] }
            ] }
          ] }
        ] }
      ]
      """
    Then the schema is refused with the issues:
      | path                     | message                                  |
      | 1.blocks.0.fields.0.type | A block can’t contain another blocks field |

  Scenario: No modular blocks in a global field
    When "Olive Owner" creates a global field titled "Layout" with schema:
      """
      [
        { "uid": "parts", "displayName": "Parts", "type": "blocks", "blocks": [
          { "uid": "text", "displayName": "Text", "type": "group", "fields": [{ "uid": "body", "displayName": "Body", "type": "text" }] }
        ] }
      ]
      """
    Then the schema is refused with the issues:
      | path   | message                                   |
      | 0.type | A global field can’t contain a blocks field |
