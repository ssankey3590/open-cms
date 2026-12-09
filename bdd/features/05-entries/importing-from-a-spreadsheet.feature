Feature: Importing entries from a spreadsheet
  Entries of one content type can be made from an Excel workbook or a CSV file whose columns
  are the ones the spreadsheet export writes: a row per entry, a column per field. Each row
  becomes a draft; a row with an Entry ID can instead update that entry, when updating is
  turned on. Before anything is saved, a preview shows what each row will do and what's wrong
  with it, and an import with problems saves nothing unless rows with problems are skipped.

  Background:
    Given a project "Shop" with members:
      | name           | role       |
      | Olive Owner    | owner      |
      | Ann Author     | author     |
      | Sam Subscriber | subscriber |
    And the project has a content type "Maker" with fields:
      | uid   | name  | type | required |
      | title | Title | text | yes      |
    And the project has a content type "Product" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "sku", "displayName": "SKU", "type": "text", "unique": true },
        { "uid": "price", "displayName": "Price", "type": "number" },
        { "uid": "maker", "displayName": "Maker", "type": "reference", "refTo": ["maker"] },
        { "uid": "parts", "displayName": "Parts", "type": "group", "multiple": true, "fields": [
          { "uid": "name", "displayName": "Name", "type": "text" },
          { "uid": "count", "displayName": "Count", "type": "number" }
        ] }
      ]
      """
    And "Olive Owner" has created a "Maker" entry titled "Acme"
    And "Olive Owner" has created a "Product" entry with:
      """
      { "title": "Mug", "sku": "MUG-1", "price": 12.5, "maker": "{entry:Acme}" }
      """

  Scenario: The preview shows what each row will do, and saves nothing
    Given a spreadsheet "products.csv":
      | Title | SKU   | Price | Maker | Parts › Name | Parts › Count | Notes   |
      | Plate | PL-1  | 8     | Acme  | Rim\nBase    | 1\n1          | fragile |
      | Bowl  | BW-1  | lots  | Zeta  |              |               |         |
    When "Olive Owner" previews importing "products.csv" as "Product" entries
    Then the import preview's rows are:
      | row | action | title | problems                                                              |
      | 2   | create | Plate |                                                                       |
      | 3   | create | Bowl  | Price: "lots" isn’t a number; Maker: No entry it can link to is called "Zeta" |
    And the import preview leaves out the columns:
      | heading | reason  |
      | Notes   | unknown |
    When "Olive Owner" lists the entries
    Then the list counts 2 entries in all

  Scenario: Each row becomes a draft with its values
    Given a spreadsheet "products.csv":
      | Title | Price | Maker | Parts › Name | Parts › Count |
      | Plate | 8     | Acme  | Rim\nBase    | 1\n2          |
    When "Ann Author" imports "products.csv" as "Product" entries
    Then the import made 1 entry and updated 0
    And the entry "Plate" has the values:
      """
      { "title": "Plate", "price": 8, "maker": "{entry:Acme}", "parts": [{ "name": "Rim", "count": 1 }, { "name": "Base", "count": 2 }] }
      """
    And the entry "Plate" has the stage "Draft"
    And the audit log lists these actions on the entry "Plate":
      | action        |
      | entry.created |

  Scenario: Updating entries by their Entry ID keeps the fields the file doesn't hold
    Given a spreadsheet "prices.csv":
      | Entry ID    | Price | Stage    |
      | {entry:Mug} | 14    | Approved |
      |             | 3     |          |
    When "Olive Owner" previews importing "prices.csv" as "Product" entries, updating existing ones
    Then the import preview's rows are:
      | row | action | title | problems |
      | 2   | update | Mug   |          |
      | 3   | create |       |          |
    And the import preview leaves out the columns:
      | heading | reason    |
      | Stage   | read_only |
    When "Olive Owner" imports "prices.csv" as "Product" entries, updating existing ones
    Then the import made 1 entry and updated 1
    And the entry "Mug" has the values:
      """
      { "title": "Mug", "sku": "MUG-1", "price": 14, "maker": "{entry:Acme}" }
      """
    And the history of the entry "Mug" holds 2 versions

  Scenario: A row with an Entry ID needs updating turned on
    Given a spreadsheet "prices.csv":
      | Entry ID    | Price |
      | {entry:Mug} | 14    |
    When "Olive Owner" previews importing "prices.csv" as "Product" entries
    Then the import preview's rows are:
      | row | action | title | problems                                                                          |
      | 2   | update | Mug   | Entry ID: This row updates an entry: turn on updating existing entries, or clear the ID |

  Scenario: An import with problems saves nothing, unless rows with problems are skipped
    Given a spreadsheet "products.csv":
      | Title | Price |
      | Plate | 8     |
      | Bowl  | lots  |
    When "Olive Owner" imports "products.csv" as "Product" entries
    Then the request is refused with status 400 and code "import_problems"
    When "Olive Owner" lists the entries
    Then the list counts 2 entries in all
    When "Olive Owner" imports "products.csv" as "Product" entries, skipping rows with problems
    Then the import made 1 entry and updated 0
    And the response contains:
      """
      { "skipped": 1 }
      """

  Scenario: Unique values can't clash with other entries or other rows
    Given a spreadsheet "products.csv":
      | Title | SKU   |
      | Cup   | mug-1 |
      | Jug   | JG-1  |
      | Jar   | jg-1  |
    When "Olive Owner" previews importing "products.csv" as "Product" entries
    Then the import preview's rows are:
      | row | action | title | problems                      |
      | 2   | create | Cup   | SKU: Already used by "Mug"    |
      | 3   | create | Jug   |                               |
      | 4   | create | Jar   | SKU: Already used by row 3    |

  Scenario: Values are checked as a draft save checks them
    Given the project has a content type "Contact" with schema:
      """
      [
        { "uid": "title", "displayName": "Name", "type": "text", "required": true },
        { "uid": "email", "displayName": "Email", "type": "text", "options": { "format": "email" } }
      ]
      """
    And a spreadsheet "contacts.csv":
      | Name | Email   |
      | Ada  | ada@x   |
      |      | b@x.org |
    When "Olive Owner" previews importing "contacts.csv" as "Contact" entries
    Then the import preview's rows are:
      | row | action | title | problems                          |
      | 2   | create | Ada   | Email: Enter a valid email address |
      | 3   | create |       |                                   |

  Scenario: Rights are checked row by row
    Given "Olive Owner" has created a "Product" entry titled "Bowl"
    And "Ann Author" has created a "Product" entry titled "Cup"
    And a spreadsheet "prices.csv":
      | Entry ID     | Price |
      | {entry:Bowl} | 1     |
      | {entry:Cup}  | 2     |
    When "Ann Author" previews importing "prices.csv" as "Product" entries, updating existing ones
    Then the import preview's rows are:
      | row | action | title | problems                            |
      | 2   | update | Bowl  | Entry ID: You can’t edit this entry |
      | 3   | update | Cup   |                                     |

  Scenario: Only entries of the content type, and not in the Trash
    Given "Olive Owner" has created a "Product" entry titled "Bowl"
    And "Olive Owner" has deleted the entry "Bowl"
    And a spreadsheet "prices.csv":
      | Entry ID     | Price |
      | {entry:Acme} | 1     |
      | {entry:Bowl} | 2     |
    When "Olive Owner" previews importing "prices.csv" as "Product" entries, updating existing ones
    Then the import preview's rows are:
      | row | action | title | problems                                  |
      | 2   | update |       | Entry ID: No Product entry has this ID    |
      | 3   | update |       | Entry ID: No Product entry has this ID    |

  Scenario: A file needs at least one of the content type's columns
    Given a spreadsheet "other.csv":
      | Colour | Size |
      | Red    | L    |
    When "Olive Owner" previews importing "other.csv" as "Product" entries
    Then the request is refused with status 400 and code "no_columns"

  Scenario: Subscribers can't import
    Given a spreadsheet "products.csv":
      | Title |
      | Plate |
    When "Sam Subscriber" imports "products.csv" as "Product" entries
    Then the request is refused with status 403
