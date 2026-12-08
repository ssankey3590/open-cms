Feature: Unique fields
  A single-line text or number field can be unique: no two entries of the content type may
  hold the same value in it, such as a product code or an article's slug. Text is compared
  without case, without spaces around it and whatever way accents were typed, so "ABC-1" and
  " abc-1 " are the same value. An empty value isn't a value, so any number of entries can
  leave the field empty. Every save checks it, drafts included, so the form says so as soon
  as a value is taken. Entries in the Trash don't hold on to their values.

  Only top-level fields of a content type can be unique, holding one value, not translated,
  and not Markdown.

  Background:
    Given a project "Shop" with members:
      | name         | role   |
      | Olive Owner  | owner  |
      | Eddie Editor | editor |
    And the project has a content type "Product" with fields:
      | uid   | name  | type   | required | unique |
      | title | Title | text   | yes      |        |
      | code  | Code  | text   |          | yes    |
      | rank  | Rank  | number |          | yes    |
    And "Eddie Editor" has created a "Product" entry with:
      """
      { "title": "Widget", "code": "W-1", "rank": 1 }
      """

  Scenario: A value another entry has is refused, naming that entry
    When "Eddie Editor" saves a new "Product" entry with:
      """
      { "title": "Gadget", "code": "W-1", "rank": 1 }
      """
    Then the entry's values are refused with:
      | field | message                  |
      | code  | Already used by "Widget" |
      | rank  | Already used by "Widget" |

  Scenario Outline: Case and spaces around the value don't make a new value
    When "Eddie Editor" saves a new "Product" entry with:
      """
      { "title": "Gadget", "code": "<code>" }
      """
    Then the entry's values are refused with:
      | field | message                  |
      | code  | Already used by "Widget" |

    Examples:
      | code               |
      | w-1                |
      | \\u0020W-1\\u0020    |

  Scenario: Drafts are checked too, so autosave says the value is taken
    Given "Eddie Editor" has created a "Product" entry with:
      """
      { "title": "Gadget", "code": "G-1" }
      """
    When "Eddie Editor" saves the entry "Gadget" with:
      """
      { "title": "Gadget", "code": "w-1" }
      """
    Then the entry's values are refused with:
      | field | message                  |
      | code  | Already used by "Widget" |

  Scenario: An entry keeps its own value, and empty values are free
    When "Eddie Editor" saves the entry "Widget" with:
      """
      { "title": "Widget", "code": "W-1", "rank": 1 }
      """
    Then the request succeeds
    When "Eddie Editor" saves a new "Product" entry with:
      """
      { "title": "Unnumbered one" }
      """
    Then the request succeeds with status 201
    When "Eddie Editor" saves a new "Product" entry with:
      """
      { "title": "Unnumbered two", "code": "" }
      """
    Then the request succeeds with status 201

  Scenario: An entry in the Trash frees its values
    When "Eddie Editor" deletes the entry "Widget"
    And "Eddie Editor" saves a new "Product" entry with:
      """
      { "title": "New widget", "code": "W-1", "rank": 1 }
      """
    Then the request succeeds with status 201

  Scenario: An entry can't come back from the Trash while another entry has its value
    Given "Eddie Editor" has deleted the entry "Widget"
    And "Eddie Editor" has created a "Product" entry with:
      """
      { "title": "New widget", "code": "w-1" }
      """
    When "Eddie Editor" restores the entry "Widget" from the Trash
    Then the request is refused with status 409 and code "unique_conflict"
    And the error message contains "Its Code \"W-1\" is now used by \"New widget\". Change one of them first."

  Scenario: A field can't become unique while entries share a value
    Given the project has a content type "Article" with fields:
      | uid   | name  | type | required |
      | title | Title | text | yes      |
      | slug  | Slug  | text |          |
    And "Eddie Editor" has created a "Article" entry with:
      """
      { "title": "Spring sale", "slug": "sale" }
      """
    And "Eddie Editor" has created a "Article" entry with:
      """
      { "title": "Autumn sale", "slug": "Sale" }
      """
    When "Olive Owner" saves the content type "Article" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "slug", "displayName": "Slug", "type": "text", "unique": true }
      ]
      """
    Then the request is refused with status 409 and code "duplicate_values"
    And the error message contains "Slug can’t be unique yet: some entries share a value. Change them first: \"sale\" (Spring sale, Autumn sale)."

  Scenario: Once a field stops being unique, its values are free
    When "Olive Owner" saves the content type "Product" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "code", "displayName": "Code", "type": "text" },
        { "uid": "rank", "displayName": "Rank", "type": "number", "unique": true }
      ]
      """
    Then the request succeeds
    When "Eddie Editor" saves a new "Product" entry with:
      """
      { "title": "Gadget", "code": "W-1" }
      """
    Then the request succeeds with status 201

  Scenario: Only single-value, untranslated, plain text and number fields at the top level can be unique
    When "Olive Owner" creates a content type titled "Page" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "tags", "displayName": "Tags", "type": "text", "multiple": true, "unique": true },
        { "uid": "name", "displayName": "Name", "type": "text", "localized": true, "unique": true },
        { "uid": "intro", "displayName": "Intro", "type": "text", "options": { "markdown": true }, "unique": true },
        { "uid": "seo", "displayName": "SEO", "type": "group", "fields": [
          { "uid": "slug", "displayName": "Slug", "type": "text", "unique": true }
        ] }
      ]
      """
    Then the schema is refused with the issues:
      | path              | message                                               |
      | 1.unique          | A unique field holds one value                        |
      | 2.unique          | A unique field can’t be translatable                  |
      | 3.unique          | Markdown text can’t be unique                         |
      | 4.fields.0.unique | Only top-level fields of a content type can be unique |
