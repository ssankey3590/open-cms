Feature: Adding pages as you write
  In a flexible document, writers add pages as they write, each one of the team's sections:
  a page of text, a table, a diagram and so on. They name each page, put the pages in the
  order they want and remove the ones they don't need, and the document follows the list.
  Team admins can make a new kind of page without leaving the entry.

  Background:
    Given a team "Northwind" with members:
      | name      | role  |
      | Ada Admin | admin |
    And the team "Northwind" has the built-in sections
    And a project "Proposals" in team "Northwind" with members:
      | name         | role   |
      | Ada Admin    | owner  |
      | Wendy Writer | author |
    And the project has a flexible content type "Report"
    And "Wendy Writer" has created a "Report" entry titled "Q3"

  Scenario: Adding pages, each named by its page title
    When "Wendy Writer" adds a "Text" page titled "Background" to the entry "Q3"
    And "Wendy Writer" adds a "Key facts" page titled "Numbers" to the entry "Q3"
    Then the request succeeds
    And the pages of the entry "Q3" are listed as "Background, Numbers"

  Scenario: A page without a title yet is named after its section
    When "Wendy Writer" adds a "Table" page titled "" to the entry "Q3"
    Then the request succeeds
    And the pages of the entry "Q3" are listed as "Table"

  Scenario: Each page is checked against its section
    When "Wendy Writer" saves the entry "Q3" with:
      """
      { "title": "Q3", "pages": [{ "_block": "key_facts", "title": "Numbers", "facts": [{ "item": 1 }] }] }
      """
    Then the request is refused with status 400 and code "invalid_entry"
    And the entry's errors include "pages.0.facts.0.item"

  Scenario: A page needs its title before the document goes for review
    Given "Wendy Writer" has added a "Text" page titled "" to the entry "Q3"
    When "Wendy Writer" moves the entry "Q3" to "in review"
    Then the request is refused with status 400 and code "invalid_entry"
    And the entry's errors include "pages.0.title"

  Scenario: Moving pages
    Given "Wendy Writer" has added a "Text" page titled "Background" to the entry "Q3"
    And "Wendy Writer" has added a "Key facts" page titled "Numbers" to the entry "Q3"
    And "Wendy Writer" has added a "Table" page titled "Costs" to the entry "Q3"
    When "Wendy Writer" moves page 3 of the entry "Q3" to after page 1
    Then the request succeeds
    And the pages of the entry "Q3" are listed as "Background, Costs, Numbers"
    When "Wendy Writer" moves page 3 of the entry "Q3" to the top
    Then the pages of the entry "Q3" are listed as "Numbers, Background, Costs"

  Scenario: Removing a page removes what's on it
    Given "Wendy Writer" has added a "Text" page titled "Background" to the entry "Q3"
    And "Wendy Writer" has added a "Key facts" page titled "Numbers" to the entry "Q3"
    When "Wendy Writer" removes page 1 of the entry "Q3"
    Then the request succeeds
    And the pages of the entry "Q3" are listed as "Numbers"

  Scenario: The document follows the list, each page starting a new page
    Given "Wendy Writer" has added a "Text" page titled "Background" to the entry "Q3"
    And "Wendy Writer" has added a "Key facts" page titled "Numbers" to the entry "Q3"
    And "Wendy Writer" has moved page 2 of the entry "Q3" to the top
    When "Wendy Writer" exports the entry "Q3" to PDF and the export finishes
    Then in the PDF, new pages start with the headings "Numbers, Background"

  Scenario: A team admin makes a new kind of page from the entry
    When "Ada Admin" opens the flexible document "Q3"
    Then the response contains:
      """
      { "actions": { "canCreateSections": true } }
      """
    When "Ada Admin" makes a new section "Costs" from the entry "Q3" with the fields:
      | name   | type   |
      | Amount | number |
      | Notes  | text   |
    Then the request succeeds
    And the pages of the entry "Q3" are listed as "Costs"
    And the "report" content type of project "Proposals" offers the pages "Text, Table, Diagram, Image, Key facts, Costs"
    And the "Costs" pages of the "report" content type in project "Proposals" have the fields "title, amount, notes"

  Scenario: Writers who aren't team admins ask a team admin for new kinds of page
    When "Wendy Writer" opens the flexible document "Q3"
    Then the response contains:
      """
      { "actions": { "canCreateSections": false } }
      """
    When "Wendy Writer" makes a new section "Costs" from the entry "Q3" with the fields:
      | name   | type   |
      | Amount | number |
    Then the request is refused with status 403
