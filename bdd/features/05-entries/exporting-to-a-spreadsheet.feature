Feature: Exporting entries to a spreadsheet
  Entries of one content type can be saved as an Excel workbook or a CSV file: a row per
  entry, newest change first, and a column per field chosen. Groups give a column per field
  inside them, references show the linked entry's title, and a field's several values go on
  lines of their own. The export takes either the entries picked in the list, or every entry
  matching the list's filters, up to 1,000 at a time.

  Background:
    Given a project "Shop" with members:
      | name           | role       |
      | Olive Owner    | owner      |
      | Sam Subscriber | subscriber |
    And the project's languages are set to:
      | code  | name    | fallback |
      | en-us | English |          |
      | fr-fr | French  |          |
    And the project has a content type "Maker" with fields:
      | uid   | name  | type | required |
      | title | Title | text | yes      |
    And the project has a content type "Product" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true, "localized": true },
        { "uid": "price", "displayName": "Price", "type": "number" },
        { "uid": "maker", "displayName": "Maker", "type": "reference", "refTo": ["maker"] },
        { "uid": "photo", "displayName": "Photo", "type": "asset" },
        { "uid": "specs", "displayName": "Specs", "type": "table" },
        { "uid": "parts", "displayName": "Parts", "type": "group", "multiple": true, "fields": [
          { "uid": "name", "displayName": "Name", "type": "text" },
          { "uid": "count", "displayName": "Count", "type": "number" }
        ] }
      ]
      """
    And "Olive Owner" has created a "Maker" entry titled "Acme"
    And "Olive Owner" has created a "Product" entry with:
      """
      { "title": "Mug", "price": 12.5, "maker": "{entry:Acme}", "parts": [{ "name": "Handle", "count": 1 }, { "name": "Cup", "count": 1 }] }
      """
    And the entry "Mug" has been translated to "fr-fr":
      """
      { "title": "Tasse" }
      """
    And "Olive Owner" has created a "Product" entry with:
      """
      { "title": "Plate", "price": 8 }
      """

  Scenario: The columns a content type's entries can be exported with
    When "Sam Subscriber" asks which columns "Product" entries can be exported with
    Then the columns offered are:
      | column       | heading            |
      | title        | Title              |
      | price        | Price              |
      | maker        | Maker              |
      | parts.name   | Parts › Name       |
      | parts.count  | Parts › Count      |
      | $id          | Entry ID           |
      | $stage       | Stage              |
      | $publishedIn | Live in            |
      | $updatedAt   | Last changed (UTC) |

  Scenario: Every field's column, a row per entry, newest change first
    When "Sam Subscriber" exports the "Product" entries to a spreadsheet
    Then the file is an "Excel workbook" named "Product.xlsx"
    And the spreadsheet holds 2 entries
    And the spreadsheet's rows are:
      | Title | Price | Maker | Parts › Name | Parts › Count |
      | Plate | 8     |       |              |               |
      | Mug   | 12.5  | Acme  | Handle\nCup  | 1\n1          |

  Scenario: Checkboxes, choices and several values, as they read
    Given the project has a content type "Item" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "in_stock", "displayName": "In stock", "type": "boolean" },
        { "uid": "color", "displayName": "Color", "type": "select", "options": { "choices": [{ "value": "red", "label": "Bright red" }] } },
        { "uid": "tags", "displayName": "Tags", "type": "text", "multiple": true }
      ]
      """
    And "Olive Owner" has created a "Item" entry with:
      """
      { "title": "Kettle", "in_stock": false, "color": "red", "tags": ["kitchen", "steel"] }
      """
    When "Sam Subscriber" exports the "Item" entries to a spreadsheet
    Then the spreadsheet's rows are:
      | Title  | In stock | Color      | Tags           |
      | Kettle | No       | Bright red | kitchen\nsteel |

  Scenario: The entries and columns picked, in a language, as CSV
    When "Sam Subscriber" exports the "Product" entries to a spreadsheet with:
      """
      { "entryIds": ["{entry:Mug}"], "columns": ["$id", "title", "$stage"], "format": "csv", "locale": "fr-fr" }
      """
    Then the file is a "CSV file" named "Product.csv"
    And the spreadsheet's rows are:
      | Entry ID    | Title | Stage |
      | {entry:Mug} | Tasse | Draft |

  Scenario: Where each entry is live
    Given the entry "Mug" has been published to "production"
    When "Sam Subscriber" exports the "Product" entries to a spreadsheet with:
      """
      { "columns": ["title", "$publishedIn"] }
      """
    Then the spreadsheet's rows are:
      | Title | Live in    |
      | Plate |            |
      | Mug   | production |

  Scenario Outline: Every entry matching the list's filters
    When "Sam Subscriber" exports the "Product" entries to a spreadsheet with:
      """
      { "columns": ["title"], <filters> }
      """
    Then the spreadsheet holds <count> entries

    Examples:
      | filters                           | count |
      | "q": "MU"                         | 1     |
      | "stage": "draft"                  | 2     |
      | "stage": "approved"               | 0     |
      | "mine": true                      | 0     |

  Scenario: "Export all…" with the list filtered by stage
    When "Sam Subscriber" filters the entries list by the stage "Draft" and exports all the "Product" entries
    Then the spreadsheet holds 2 entries

  Scenario: Picked entries or filters, not both
    When "Sam Subscriber" exports the "Product" entries to a spreadsheet with:
      """
      { "entryIds": ["{entry:Mug}"], "q": "Mug" }
      """
    Then the request is refused with status 400

  Scenario: Entries of one content type at a time
    When "Sam Subscriber" exports the "Product" entries to a spreadsheet with:
      """
      { "entryIds": ["{entry:Mug}", "{entry:Acme}"] }
      """
    Then the request is refused with status 400 and code "mixed_content_types"

  Scenario: Files, tables and diagrams don't fit in a cell
    When "Sam Subscriber" exports the "Product" entries to a spreadsheet with:
      """
      { "columns": ["title", "photo", "specs"] }
      """
    Then the request is refused with status 400 and code "unknown_columns"
    And the response contains:
      """
      { "details": { "columns": ["photo", "specs"] } }
      """

  Scenario: Only the project's languages
    When "Sam Subscriber" exports the "Product" entries to a spreadsheet with:
      """
      { "locale": "de-de" }
      """
    Then the request is refused with status 400 and code "unknown_locale"

  Scenario: At most 1,000 entries at a time
    Given the project has 1000 more "Product" entries
    When "Sam Subscriber" exports the "Product" entries to a spreadsheet
    Then the request is refused with status 400 and code "too_many_entries"
    When "Sam Subscriber" exports the "Product" entries to a spreadsheet with:
      """
      { "columns": ["title"], "q": "extra 1" }
      """
    Then the spreadsheet holds 112 entries

  Scenario: People outside the project can't export its entries
    Given a user "Uma Outsider"
    When "Uma Outsider" exports the "Product" entries to a spreadsheet
    Then the request is refused with status 404
