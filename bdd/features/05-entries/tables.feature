Feature: Tables
  A table field holds rows and columns of text: a budget, a price list, a schedule. People type
  into it, or bring the data in from Excel or a CSV file, which the server reads without keeping
  it. A field can fix its columns, so every entry's table has the same ones. Tables export as
  spreadsheets that open safely in Excel.

  Background:
    Given a project "Planning" with members:
      | name           | role       |
      | Olive Owner    | owner      |
      | Sam Subscriber | subscriber |
    And the project has a content type "Plan" with fields:
      | uid    | name   | type  | required | options                                         |
      | title  | Title  | text  | yes      |                                                 |
      | budget | Budget | table |          | { "maxRows": 3 }                                |
      | prices | Prices | table |          | { "columns": ["Item", "Price"] }                |
    And "Olive Owner" has created a "Plan" entry titled "Q4"

  Scenario: A table is a header and rows of text cells
    When "Olive Owner" saves the entry "Q4" with:
      """
      { "title": "Q4", "budget": { "header": ["Item", "Cost", "Paid"], "rows": [["Rent", 1200, true], ["Food"]] } }
      """
    Then the request succeeds
    And the stored "budget" of "Q4" is:
      """
      { "header": ["Item", "Cost", "Paid"], "rows": [["Rent", "1200", "true"], ["Food", "", ""]] }
      """

  Scenario: A table without columns is stored as nothing
    When "Olive Owner" saves the entry "Q4" with:
      """
      { "title": "Q4", "budget": { "header": [], "rows": [] } }
      """
    Then the request succeeds
    And the stored "budget" of "Q4" is empty

  Scenario Outline: Tables that don't fit are refused
    When "Olive Owner" saves the entry "Q4" with:
      """
      { "title": "Q4", "budget": <table> }
      """
    Then the field error at "<at>" says "<error>"

    Examples:
      | table                                                             | at              | error                                             |
      | "Rent, 1200"                                                      | budget          | A table is { header: [...], rows: [[...], ...] }  |
      | { "header": ["Item"], "rows": [["Rent", "1200"]] }                | budget.rows.0   | Row 1 has more cells than the table has columns   |
      | { "header": ["Item"], "rows": [[{ "amount": 1 }]] }               | budget.rows.0.0 | Cells hold text                                   |
      | { "header": ["Item"], "rows": [["a"], ["b"], ["c"], ["d"]] }      | budget          | At most 3 rows                                    |

  Scenario: At most 30 columns
    When "Olive Owner" puts a table of 31 columns and 2 rows in the "budget" of "Q4"
    Then the field error at "budget" says "At most 30 columns"

  Scenario: At most 2,000 characters in a cell
    When "Olive Owner" puts a table with a cell of 2001 characters in the "budget" of "Q4"
    Then the field error at "budget.rows.0.0" says "At most 2000 characters in a cell"

  Scenario: Fixed columns: a draft may still differ, review needs exactly those columns
    When "Olive Owner" saves the entry "Q4" with:
      """
      { "title": "Q4", "prices": { "header": ["Item", "Cost"], "rows": [["Tea", "2.50"]] } }
      """
    Then the request succeeds
    When "Olive Owner" moves the entry "Q4" to "in review"
    Then the field error at "prices" says "The columns must be: Item, Price"
    When "Olive Owner" saves the entry "Q4" with:
      """
      { "title": "Q4", "prices": { "header": ["Item", "Price"], "rows": [["Tea", "2.50"]] } }
      """
    And "Olive Owner" moves the entry "Q4" to "in review"
    Then the request succeeds

  Scenario: Fixed columns: publishing needs exactly those columns
    Given "Olive Owner" has created a "Plan" entry with:
      """
      { "title": "Tea prices", "prices": { "header": ["Price", "Item"], "rows": [["2.50", "Tea"]] } }
      """
    When "Olive Owner" publishes the entry "Tea prices" to "production"
    Then the field error at "prices" says "The columns must be: Item, Price"

  Scenario: Reading a workbook: every sheet, cells as they display
    Given an Excel workbook "budget.xlsx" with dates, a percentage, formulas and a hidden sheet
    When "Olive Owner" reads the spreadsheet "budget.xlsx"
    Then the request succeeds
    And the spreadsheet has 2 sheets
    And the spreadsheet has a sheet "Budget & costs":
      | Item         | Cost   | Due              | Share |      |
      | Rent & bills | 1200.5 | 2024-11-01       | 25%   |      |
      |              |        |                  |       |      |
      | Total        | 0.3    | 2024-11-01 12:00 |       | TRUE |
    And the spreadsheet has a sheet "Notes":
      | Draft figures |
    And the sheet "Notes" is hidden
    And nothing of the spreadsheet was kept

  Scenario: Reading a workbook the app exported
    Given a workbook "prices.xlsx" with a sheet "Prices":
      | Item  | Price |
      | Tea   | 2.50  |
      | Cake  | 3     |
    When "Olive Owner" reads the spreadsheet "prices.xlsx"
    Then the spreadsheet has a sheet "Prices":
      | Item  | Price |
      | Tea   | 2.50  |
      | Cake  | 3     |

  Scenario: Reading CSV saved by Excel in the Windows encoding
    Given a CSV file "people.csv" saved in the Windows encoding:
      """
      Name;Place
      Ann;Café
      "Smith; John";"Zürich"
      """
    When "Olive Owner" reads the spreadsheet "people.csv"
    Then the spreadsheet has a sheet "people":
      | Name        | Place  |
      | Ann         | Café   |
      | Smith; John | Zürich |

  Scenario: Reading a tab-separated file
    Given a tab-separated file "costs.tsv":
      | Item       | Cost  |
      | Tea, milk  | 1,50  |
    When "Olive Owner" reads the spreadsheet "costs.tsv"
    Then the spreadsheet has a sheet "costs":
      | Item      | Cost |
      | Tea, milk | 1,50 |

  Scenario Outline: Files that can't be read as spreadsheets
    Given a file "<file>" holding "<content>"
    When "Olive Owner" reads the spreadsheet "<file>"
    Then the request is refused with status 400 and code "invalid_spreadsheet"
    And the error message contains "<message>"

    Examples:
      | file        | content                     | message                                         |
      | old.xls     | an old Excel workbook       | Old Excel files (.xls) can’t be read            |
      | sheet.ods   | an OpenDocument spreadsheet | OpenDocument spreadsheets (.ods) can’t be read  |
      | broken.xlsx | a damaged workbook          | This file can’t be opened as a spreadsheet      |
      | notes.xlsx  | a zip without a workbook    | This isn’t an Excel workbook (.xlsx)            |
      | program.bin | binary data                 | This isn’t a spreadsheet                        |

  Scenario: Only people who can edit entries read spreadsheets
    Given a workbook "prices.xlsx" with a sheet "Prices":
      | Item | Price |
    When "Sam Subscriber" reads the spreadsheet "prices.xlsx"
    Then the request is refused with status 403

  Scenario: Exporting a table as a workbook, for anyone who can read entries
    When "Sam Subscriber" exports a table as "xlsx" named "Q4 costs":
      | Item        | Cost | Code | Note |
      | Rent        | 1200 | 007  | =1+1 |
      | Cake, lemon | 2.50 |      | ok   |
    Then the request succeeds
    And the response has the header "Content-Type" containing "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    And the response has the header "Content-Disposition" containing "Q4 costs.xlsx"
    And the exported file reads back as:
      | Item        | Cost | Code | Note |
      | Rent        | 1200 | 007  | =1+1 |
      | Cake, lemon | 2.50 |      | ok   |

  Scenario: Exported CSV files don't run cells that look like formulas
    When "Olive Owner" exports a table as "csv" named "Contacts":
      | Name       | Phone      | Balance | Note       |
      | Ann        | +44 20 123 | -3.5    | =HYPERLINK("http://evil.example") |
      | @Bob       | 555        | 10      | -check-    |
    Then the request succeeds
    And the response has the header "Content-Type" containing "text/csv"
    And the exported CSV file says:
      """
      Name,Phone,Balance,Note
      Ann,'+44 20 123,-3.5,"'=HYPERLINK(""http://evil.example"")"
      '@Bob,555,10,'-check-
      """

  Scenario Outline: Tables that can't be exported
    When "Olive Owner" exports "<table>" as "<format>"
    Then the request is refused with status 400

    Examples:
      | table                       | format |
      | text that isn't JSON        | xlsx   |
      | a table of 31 columns       | xlsx   |
      | a table with an unknown key | csv    |
      | a table without columns     | xlsx   |
      | a two-column table          | pdf    |
