Feature: Field types and their settings
  Every field has a type (single line text, number, select, group…) and settings for that type.
  A schema is checked as a whole when it's saved, and each problem comes back with the place it
  is about (field indexes and properties down the tree) and a message, so the builder can show
  it next to the right field.

  Background:
    Given a project "Website" with members:
      | name        | role  |
      | Olive Owner | owner |

  Scenario: A content type can use every kind of field
    Given the project has a content type "Person" with fields:
      | uid   | name  | type | required |
      | title | Title | text | yes      |
    And the project has a global field "Address" with schema:
      """
      [{ "uid": "street", "displayName": "Street", "type": "text" }]
      """
    When "Olive Owner" creates a content type titled "Showcase" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true, "options": { "minLength": 2, "maxLength": 80 } },
        { "uid": "summary", "displayName": "Summary", "type": "multiline", "options": { "maxLength": 500 } },
        { "uid": "body", "displayName": "Body", "type": "rich_text", "localized": true },
        { "uid": "rating", "displayName": "Rating", "type": "number", "options": { "min": 1, "max": 5, "integer": true } },
        { "uid": "featured", "displayName": "Featured", "type": "boolean" },
        { "uid": "launch", "displayName": "Launch", "type": "date", "options": { "min": "2026-01-01", "max": "2026-12-31" } },
        { "uid": "color", "displayName": "Color", "type": "select", "options": { "choices": [{ "value": "red", "label": "Red" }, { "value": "blue", "label": "Blue" }] } },
        { "uid": "author", "displayName": "Author", "type": "reference", "refTo": ["person"] },
        { "uid": "photos", "displayName": "Photos", "type": "asset", "multiple": true, "options": { "kind": "image" } },
        { "uid": "figures", "displayName": "Figures", "type": "table", "options": { "columns": ["Year", "Sales"], "maxRows": 20 } },
        { "uid": "flow", "displayName": "Flow", "type": "diagram" },
        { "uid": "contacts", "displayName": "Contacts", "type": "group", "multiple": true, "required": true, "fields": [
          { "uid": "name", "displayName": "Name", "type": "text" }
        ] },
        { "uid": "sections", "displayName": "Sections", "type": "blocks", "blocks": [
          { "uid": "quote", "displayName": "Quote", "type": "group", "fields": [{ "uid": "text", "displayName": "Text", "type": "multiline" }] }
        ] },
        { "uid": "office", "displayName": "Office", "type": "global_field", "globalFieldUid": "address" }
      ]
      """
    Then the request succeeds with status 201
    And the content type "Showcase" has the fields "title, summary, body, rating, featured, launch, color, author, photos, figures, flow, contacts, sections, office"

  Scenario: A schema needs at least one field
    When "Olive Owner" creates a content type titled "Empty" with schema:
      """
      []
      """
    Then the schema is refused with the issues:
      | path         | message               |
      | (the schema) | Add at least one field |

  Scenario: Unknown types and unknown settings are refused
    When "Olive Owner" creates a content type titled "Page" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "mood", "displayName": "Mood", "type": "emotion" }
      ]
      """
    Then the schema is refused with an issue at "1.type" mentioning "Invalid discriminator value"
    When "Olive Owner" creates a content type titled "Page" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true, "colour": "red" }
      ]
      """
    Then the schema is refused with an issue at "0" mentioning "colour"

  Scenario: Uids are unique on each level, well formed and not reserved
    When "Olive Owner" creates a content type titled "Page" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "title", "displayName": "Second title", "type": "text" },
        { "uid": "version", "displayName": "Version", "type": "text" },
        { "uid": "contact", "displayName": "Contact", "type": "group", "fields": [
          { "uid": "title", "displayName": "Job title", "type": "text" }
        ] }
      ]
      """
    Then the schema is refused with the issues:
      | path  | message                                  |
      | 1.uid | Another field here already uses "title"  |
      | 2.uid | "version" is reserved                    |
    When "Olive Owner" creates a content type titled "Page" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "Sub Title", "displayName": "", "type": "text" }
      ]
      """
    Then the schema is refused with the issues:
      | path          | message                                                           |
      | 1.uid         | Use lowercase letters, numbers and underscores, starting with a letter |
      | 1.displayName | Display name is required                                          |

  Scenario: A checkbox always has one value
    When "Olive Owner" creates a content type titled "Page" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "agreed", "displayName": "Agreed", "type": "boolean", "required": true, "multiple": true }
      ]
      """
    Then the schema is refused with the issues:
      | path       | message                                                  |
      | 1.required | A checkbox always has a value, so it cannot be required  |
      | 1.multiple | A checkbox cannot hold multiple values                   |

  Scenario Outline: Some fields hold a single value
    When "Olive Owner" creates a content type titled "Page" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "many", "displayName": "Many", "type": "<type>", "multiple": true <extra> }
      ]
      """
    Then the schema is refused with the issues:
      | path       | message   |
      | 1.multiple | <message> |

    Examples:
      | type      | extra                                                                                                   | message                                                                                    |
      | rich_text |                                                                                                         | Rich text can’t hold multiple values; use a blocks field for repeating sections            |
      | table     |                                                                                                         | A table field holds one table; put it in a group with multiple items for several           |
      | diagram   |                                                                                                         | A diagram field holds one diagram; put it in a group with multiple items for several       |
      | blocks    | , "blocks": [{ "uid": "quote", "displayName": "Quote", "type": "group", "fields": [{ "uid": "text", "displayName": "Text", "type": "text" }] }] | A blocks field is always a list |

  Scenario: Limits must make sense
    When "Olive Owner" creates a content type titled "Page" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true, "options": { "minLength": 10, "maxLength": 5 } },
        { "uid": "rating", "displayName": "Rating", "type": "number", "options": { "min": 5, "max": 1 } },
        { "uid": "launch", "displayName": "Launch", "type": "date", "options": { "min": "2026-12-31", "max": "2026-01-01" } }
      ]
      """
    Then the schema is refused with the issues:
      | path              | message                                   |
      | 0.options.minLength | Minimum length is greater than maximum length |
      | 1.options.min     | Minimum is greater than maximum           |
      | 2.options.min     | Earliest date is after latest date        |

  Scenario: A select field needs distinct choices
    When "Olive Owner" creates a content type titled "Page" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "size", "displayName": "Size", "type": "select", "options": { "choices": [] } }
      ]
      """
    Then the schema is refused with the issues:
      | path              | message                |
      | 1.options.choices | Add at least one choice |
    When "Olive Owner" creates a content type titled "Page" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "size", "displayName": "Size", "type": "select", "options": { "choices": [
          { "value": "s", "label": "Small" }, { "value": "s", "label": "Smaller" }
        ] } }
      ]
      """
    Then the schema is refused with the issues:
      | path                      | message                  |
      | 1.options.choices.1.value | Duplicate choice value "s" |

  Scenario: Groups hold fields, at most four levels deep
    When "Olive Owner" creates a content type titled "Page" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "empty", "displayName": "Empty", "type": "group", "fields": [] },
        { "uid": "a", "displayName": "A", "type": "group", "fields": [
          { "uid": "b", "displayName": "B", "type": "group", "fields": [
            { "uid": "c", "displayName": "C", "type": "group", "fields": [
              { "uid": "d", "displayName": "D", "type": "group", "fields": [
                { "uid": "e", "displayName": "E", "type": "text" }
              ] }
            ] }
          ] }
        ] }
      ]
      """
    Then the schema is refused with the issues:
      | path                                  | message                                   |
      | 1.fields                              | Add at least one field to the group       |
      | 2.fields.0.fields.0.fields.0.fields   | Groups can be nested at most 4 levels deep |

  Scenario: Only a group with multiple items can be required
    When "Olive Owner" creates a content type titled "Page" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "contact", "displayName": "Contact", "type": "group", "required": true, "fields": [
          { "uid": "name", "displayName": "Name", "type": "text" }
        ] }
      ]
      """
    Then the schema is refused with the issues:
      | path       | message                                                         |
      | 1.required | Only a group with multiple items can be required (at least one item) |

  Scenario: Only top-level fields can be translatable
    When "Olive Owner" creates a content type titled "Page" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true, "localized": true },
        { "uid": "contact", "displayName": "Contact", "type": "group", "fields": [
          { "uid": "name", "displayName": "Name", "type": "text", "localized": true }
        ] }
      ]
      """
    Then the schema is refused with the issues:
      | path                | message                                                                  |
      | 1.fields.0.localized | Only top-level fields can be translatable; make the group translatable instead |

  Scenario: Required fields may be empty in drafts but not in review
    Given the project has a content type "Event" with fields:
      | uid   | name  | type | required |
      | title | Title | text | yes      |
      | venue | Venue | text | yes      |
    When "Olive Owner" saves a new "Event" entry with:
      """
      { "title": "Launch party" }
      """
    Then the request succeeds with status 201
    When "Olive Owner" moves the entry "Launch party" to "in review"
    Then the entry's values are refused with:
      | field | message  |
      | venue | Required |

  Scenario: Entry values must fit their field's settings
    Given the project has a content type "Event" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true, "options": { "maxLength": 10 } },
        { "uid": "seats", "displayName": "Seats", "type": "number", "options": { "min": 1, "max": 100, "integer": true } },
        { "uid": "guests", "displayName": "Guests", "type": "number" },
        { "uid": "day", "displayName": "Day", "type": "date", "options": { "min": "2026-01-01" } },
        { "uid": "other_day", "displayName": "Other day", "type": "date" },
        { "uid": "size", "displayName": "Size", "type": "select", "options": { "choices": [{ "value": "s", "label": "Small" }] } }
      ]
      """
    When "Olive Owner" saves a new "Event" entry with:
      """
      { "title": "A very long title", "seats": 2.5, "guests": "many", "day": "2025-12-31", "other_day": "2026-02-30", "size": "xl" }
      """
    Then the entry's values are refused with:
      | field     | message                 |
      | title     | At most 10 characters   |
      | seats     | Enter a whole number    |
      | guests    | Enter a number          |
      | day       | On or after 2026-01-01  |
      | other_day | Enter a valid date      |
      | size      | Choose one of the options |
