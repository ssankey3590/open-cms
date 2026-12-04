Feature: Moving a team library between installations
  Each installation of OpenCMS has its own teams and libraries. A team's library, with
  the team's sections, moves to another installation as a file: any member of the team
  exports it, and a team admin on the other side previews it and imports it. The file holds
  content models only, and everything in it is checked before anything is imported.
  (Here two teams stand in for two installations: "Northwind" exports, "Southwind" imports.)

  Background:
    Given a team "Northwind" with members:
      | name       | role   |
      | Ada Admin  | admin  |
      | Mia Member | member |
    And a team "Southwind" with members:
      | name       | role   |
      | Ada Admin  | admin  |
      | Mia Member | member |
    And a project "Harbor" in team "Southwind" with members:
      | name      | role  |
      | Ada Admin | owner |
    And a project "Head office" in team "Northwind" with members:
      | name      | role  |
      | Ada Admin | owner |
    And "Ada Admin" has created a global field "Address" with schema:
      """
      [{ "uid": "city", "displayName": "City", "type": "text", "required": true }]
      """
    And the project has a content type "Office" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "address", "displayName": "Address", "type": "global_field", "globalFieldUid": "address" }
      ]
      """
    And "Ada Admin" has created a document template "Brochure" for the "Office" content type
    And "Ada Admin" has saved the "Office" content type from "Head office" to the team library
    And "Ada Admin" has saved the "Address" global field from "Head office" to the team library

  Scenario: Any member of the team exports the library as a file
    When "Mia Member" exports the library of team "Northwind"
    Then the request succeeds
    And the response has the header "Content-Disposition" containing "northwind-library-"
    And the response contains:
      """
      {
        "format": "opencms-team-library", "formatVersion": 1, "team": "Northwind",
        "items": [
          { "kind": "content_type", "uid": "office", "title": "Office", "version": 1, "sourceProject": "Head office",
            "templates": [{ "name": "Brochure" }], "globalFields": [{ "uid": "address" }] },
          { "kind": "global_field", "uid": "address", "title": "Address", "version": 1 }
        ]
      }
      """
    And the file holds no ids from this installation

  Scenario: A preview says what importing would do, and changes nothing
    Given "Ada Admin" has exported the library of team "Northwind"
    When "Ada Admin" previews importing the file into team "Southwind"
    Then the request succeeds
    And the import lists:
      | item                  | status |
      | content_type:office   | new    |
      | global_field:address  | new    |
    And the library of team "Southwind" is empty

  Scenario: Only team admins import
    Given "Mia Member" has exported the library of team "Northwind"
    When "Mia Member" previews importing the file into team "Southwind"
    Then the request is refused with status 403
    When "Mia Member" imports the file into team "Southwind"
    Then the request is refused with status 403

  Scenario: Imported items show where they came from, and projects add them as usual
    Given "Ada Admin" has exported the library of team "Northwind"
    When "Ada Admin" imports the file into team "Southwind"
    Then the request succeeds
    And the library of team "Southwind" lists:
      | kind         | uid     | title   | version | sourceProject | importedFrom |
      | global_field | address | Address | 1       | Head office   | Northwind    |
      | content_type | office  | Office  | 1       | Head office   | Northwind    |
    When "Ada Admin" adds the library's "Office" content type to the project "Harbor"
    Then the request succeeds with status 201
    And the "office" content type of project "Harbor" has the document templates "Brochure"
    And the project "Harbor" has a global field "address" with the fields "city"

  Scenario: Importing again replaces changed items and leaves the same ones alone
    Given "Ada Admin" has exported the library of team "Northwind"
    And "Ada Admin" has imported the file into team "Southwind"
    And "Ada Admin" has renamed the "office" content type of project "Head office" to "Branch office"
    And "Ada Admin" has saved the "Office" content type from "Head office" to the team library
    And "Ada Admin" has exported the library of team "Northwind"
    When "Ada Admin" imports the file into team "Southwind"
    Then the import lists:
      | item                  | status  |
      | content_type:office   | changed |
      | global_field:address  | same    |
    And the library of team "Southwind" lists:
      | kind         | uid     | title         | version | importedFrom |
      | global_field | address | Address       | 1       | Northwind    |
      | content_type | office  | Branch office | 2       | Northwind    |

  Scenario: A file with mistakes is refused, naming each one, and nothing is imported
    When "Ada Admin" imports this file into team "Southwind":
      """
      {
        "format": "opencms-team-library", "formatVersion": 1, "team": "Elsewhere",
        "items": [
          { "kind": "global_field", "uid": "address", "title": "Address",
            "schema": [{ "uid": "city", "displayName": "City", "type": "nonsense" }] },
          { "kind": "global_field", "uid": "phone", "title": "Phone",
            "schema": [{ "uid": "number", "displayName": "Number", "type": "text" }] },
          { "kind": "global_field", "uid": "phone", "title": "Phone again",
            "schema": [{ "uid": "number", "displayName": "Number", "type": "text" }] },
          { "kind": "global_field", "uid": "Bad Uid", "title": "Bad", "schema": [] }
        ]
      }
      """
    Then the request is refused with status 400 and code "invalid_library_file"
    And the error message contains "The file has 3 mistakes, so nothing was imported"
    And the mistakes named are:
      | item                 | message                |
      | global_field:address |                        |
      | global_field:phone   | It’s in the file twice |
      | item 4               |                        |
    And the library of team "Southwind" is empty

  Scenario Outline: Files that aren't team library files
    When "Ada Admin" imports a file containing '<content>' into team "Southwind"
    Then the request is refused with status 400
    And the error message contains "<message>"

    Examples:
      | content                                                                | message                                           |
      | not json                                                               | This isn’t a team library file (it isn’t JSON)    |
      | {"format": "other", "formatVersion": 1, "items": []}                   | This isn’t a team library file                    |
      | {"format": "opencms-team-library", "formatVersion": 3, "items": []}     | made by a newer version of OpenCMS             |

  Scenario: A file can be up to 5 MB
    When "Ada Admin" imports a file of 6 MB into team "Southwind"
    Then the request is refused with status 413

  Scenario: The file carries the team's sections, after the library items
    Given the team "Northwind" has the built-in sections
    And "Ada Admin" has created the section "Risks" in team "Northwind"
    When "Ada Admin" exports the library of team "Northwind"
    Then the response's "formatVersion" is "2"
    And the file holds, in order:
      | kind         | uid       |
      | content_type | office    |
      | global_field | address   |
      | section      | text      |
      | section      | table     |
      | section      | diagram   |
      | section      | image     |
      | section      | key_facts |
      | section      | risks     |
    When "Ada Admin" exports only the sections "risks, text" from the library of team "Northwind"
    Then the file holds, in order:
      | kind    | uid   |
      | section | text  |
      | section | risks |
    When "Ada Admin" exports only the library items of team "Northwind"
    Then the response's "formatVersion" is "1"

  Scenario: Imported sections reach the team's flexible documents straight away
    Given the team "Northwind" has the built-in sections
    And "Ada Admin" has created the section "Risks" in team "Northwind"
    And the team "Southwind" has the built-in sections
    And the project "Harbor" is the current project
    And the project has a flexible content type "Report"
    And "Ada Admin" has exported only the sections "key_facts, risks" from the library of team "Northwind"
    When "Ada Admin" previews importing the file into team "Southwind"
    Then the import lists:
      | item              | status |
      | section:key_facts | same   |
      | section:risks     | new    |
    When "Ada Admin" imports the file into team "Southwind"
    Then the request succeeds
    And the "report" content type of project "Harbor" is at version 2
    And the "report" content type of project "Harbor" offers the pages "Text, Table, Diagram, Image, Key facts, Risks"

  Scenario: Replacing a section that existing pages use needs confirming
    Given the team "Northwind" has the built-in sections
    And "Ada Admin" has created the section "Risks" in team "Northwind"
    And the project "Harbor" is the current project
    And the project has a flexible content type "Report"
    And "Ada Admin" has exported only the sections "risks" from the library of team "Northwind"
    And "Ada Admin" has imported the file into team "Southwind"
    And "Ada Admin" has changed the fields of section "Risks" in team "Northwind", confirming any breaking changes, to:
      """
      [
        { "uid": "title", "displayName": "Page title", "type": "text", "required": true },
        { "uid": "body", "displayName": "Text", "type": "rich_text" },
        { "uid": "owner", "displayName": "Owner", "type": "text", "required": true }
      ]
      """
    And "Ada Admin" has exported only the sections "risks" from the library of team "Northwind"
    When "Ada Admin" imports the file into team "Southwind"
    Then the request is refused with status 409 and code "breaking_changes"
    And the content types affected are "Harbor › Report"
    And the section "Risks" of team "Southwind" is at version 1
    When "Ada Admin" imports the file into team "Southwind", confirming any breaking changes
    Then the request succeeds
    And the import lists:
      | item          | status  |
      | section:risks | changed |
    And the section "Risks" of team "Southwind" is at version 2
    And the "report" content type of project "Harbor" is at version 3

  Scenario: Importing never removes a section the team has
    Given the team "Northwind" has the built-in sections
    And "Ada Admin" has created the section "Risks" in team "Northwind"
    And "Ada Admin" has created the section "Minutes" in team "Southwind"
    And "Ada Admin" has exported only the sections "risks" from the library of team "Northwind"
    When "Ada Admin" imports the file into team "Southwind"
    Then the request succeeds
    And the sections of team "Southwind" are "Minutes, Risks"
