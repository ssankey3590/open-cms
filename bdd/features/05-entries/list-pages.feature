Feature: Pages of the entries list and the file library
  The entries list and the Assets tab's file library show a page at a time, with Previous and
  Next. When entries or files are deleted (or someone else deletes them) and the page shown has
  no rows left, the list moves back to the last page that has rows instead of showing an empty
  page with no way back.

  Specified against the lists' paging (client/src/utils/paging.ts), no browser.

  Scenario: Deleting the only entry on the last page goes back a page
    Given the entries list shows 25 rows a page
    And it shows page 2 of 26 rows
    When 1 of them is deleted
    Then the list shows "1–25 of 25"

  Scenario: Deleting files on a later page goes back to the last page with files
    Given the file library shows 48 rows a page
    And it shows page 3 of 100 rows
    When 40 of them are deleted
    Then the list shows "49–60 of 60"

  Scenario: A page that still has rows stays where it is
    Given the entries list shows 25 rows a page
    And it shows page 2 of 40 rows
    When 10 of them are deleted
    Then the list shows "26–30 of 30"

  Scenario: Deleting everything goes back to the first page
    Given the entries list shows 25 rows a page
    And it shows page 2 of 30 rows
    When 30 of them are deleted
    Then the list is empty
