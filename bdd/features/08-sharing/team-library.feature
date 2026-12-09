Feature: The team library
  Team admins share a project's content types and global fields with the team's other
  projects by saving them to the team library. A content type goes with its document
  templates and the global fields it uses. The team's projects then add copies from
  Blueprints: copies never sync, so a project's content model only changes when its own
  people change it.

  Background:
    Given a team "Northwind" with members:
      | name       | role   |
      | Ada Admin  | admin  |
      | Mia Member | member |
    And a project "Branch" in team "Northwind" with members:
      | name      | role  |
      | Ada Admin | owner |
    And a project "Head office" in team "Northwind" with members:
      | name      | role   |
      | Ada Admin | owner  |
      | Ed Editor | editor |
    And "Ada Admin" has created a global field "Address" with schema:
      """
      [
        { "uid": "street", "displayName": "Street", "type": "text" },
        { "uid": "city", "displayName": "City", "type": "text" }
      ]
      """
    And the project has a content type "Office" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "address", "displayName": "Address", "type": "global_field", "globalFieldUid": "address" }
      ]
      """
    And "Ada Admin" has created a document template "Brochure" for the "Office" content type

  Scenario: A team admin saves a content type with its templates and global fields
    When "Ada Admin" saves the "Office" content type from "Head office" to the team library
    Then the request succeeds
    And the response contains:
      """
      {
        "kind": "content_type", "uid": "office", "title": "Office", "version": 1,
        "fieldCount": 2, "templateCount": 1, "globalFieldCount": 1, "sourceProject": "Head office"
      }
      """

  Scenario: Saving again replaces the library's copy and increases its version
    Given "Ada Admin" has saved the "Office" content type from "Head office" to the team library
    And "Ada Admin" has renamed the "office" content type of project "Head office" to "Branch office"
    When "Ada Admin" saves the "Office" content type from "Head office" to the team library
    Then the library of team "Northwind" lists:
      | kind         | uid    | title         | version |
      | content_type | office | Branch office | 2       |

  Scenario: Only team admins save to the library
    When "Ed Editor" saves the "Office" content type from "Head office" to the team library
    Then the request is refused with status 403
    And the error message contains "Only team admins can add to the team library"

  Scenario: Every member of the team sees the library, people outside it don't
    Given "Ada Admin" has saved the "Office" content type from "Head office" to the team library
    And "Ada Admin" has saved the "Address" global field from "Head office" to the team library
    And a user "Otto Outsider"
    When "Mia Member" looks at the library of team "Northwind"
    Then the request succeeds
    And the library listed is:
      | kind         | uid     | title   | version | sourceProject |
      | global_field | address | Address | 1       | Head office   |
      | content_type | office  | Office  | 1       | Head office   |
    When "Otto Outsider" looks at the library of team "Northwind"
    Then the request is refused with status 404

  Scenario: Another project of the team adds a copy, with its templates and global fields
    Given "Ada Admin" has saved the "Office" content type from "Head office" to the team library
    When "Ada Admin" adds the library's "Office" content type to the project "Branch"
    Then the request succeeds with status 201
    And the project "Branch" has a content type "office" titled "Office" at version 1
    And the project "Branch" has a global field "address" with the fields "street, city"
    And the "office" content type of project "Branch" has the document templates "Brochure"
    When "Ada Admin" adds the library's "Office" content type to the project "Branch"
    Then the request is refused with status 409

  Scenario: Copies never sync
    Given "Ada Admin" has saved the "Office" content type from "Head office" to the team library
    And "Ada Admin" has added the library's "Office" content type to the project "Branch"
    When "Ada Admin" renames the "office" content type of project "Head office" to "Head office building"
    And "Ada Admin" saves the "Office" content type from "Head office" to the team library
    Then the project "Branch" has a content type "office" titled "Office" at version 1

  Scenario: A project keeps its own global field with the same UID
    Given "Ada Admin" has saved the "Office" content type from "Head office" to the team library
    And the project "Branch" is the current project
    And "Ada Admin" has created a global field "Address" with schema:
      """
      [{ "uid": "line", "displayName": "Line", "type": "text" }]
      """
    When "Ada Admin" adds the library's "Office" content type to the project "Branch"
    Then the request succeeds with status 201
    And the project "Branch" has a global field "address" with the fields "line"

  Scenario: Global fields are shared on their own too
    Given "Ada Admin" has saved the "Address" global field from "Head office" to the team library
    When "Ed Editor" adds the library's "Address" global field to the project "Head office"
    Then the request is refused with status 403
    When "Ada Admin" adds the library's "Address" global field to the project "Head office"
    Then the request is refused with status 409
    When "Ada Admin" adds the library's "Address" global field to the project "Branch"
    Then the request succeeds with status 201
    And the response contains:
      """
      { "kind": "global_field", "uid": "address" }
      """
    And the project "Branch" has a global field "address" with the fields "street, city"

  Scenario: A content type that links to content types the project lacks is refused
    Given the project has a content type "Person" with schema:
      """
      [
        { "uid": "title", "displayName": "Name", "type": "text", "required": true },
        { "uid": "office", "displayName": "Office", "type": "reference", "refTo": ["office", "person"] }
      ]
      """
    And "Ada Admin" has saved the "Person" content type from "Head office" to the team library
    When "Ada Admin" adds the library's "Person" content type to the project "Branch"
    Then the request is refused with status 400 and code "missing_content_types"
    And the response contains:
      """
      { "details": { "uids": ["office"] } }
      """
    And the error message contains "Add those first"
    And the project "Branch" has no content type "person"

  Scenario: Word and Markdown templates stay behind
    Given "Ada Admin" has uploaded a Word template "Letter" for the "Office" content type
    And "Ada Admin" has uploaded a Markdown template "Notes" for the "Office" content type
    When "Ada Admin" saves the "Office" content type from "Head office" to the team library
    Then the response contains:
      """
      { "templateCount": 1 }
      """
    When "Ada Admin" adds the library's "Office" content type to the project "Branch"
    Then the "office" content type of project "Branch" has the document templates "Brochure"

  Scenario: The library is private to its team
    Given "Ada Admin" has saved the "Office" content type from "Head office" to the team library
    And a team "Southwind" with members:
      | name          | role  |
      | Otto Outsider | admin |
    And a project "Harbor" in team "Southwind" with members:
      | name          | role  |
      | Otto Outsider | owner |
    When "Otto Outsider" adds the library's "Office" content type to the project "Harbor"
    Then the request is refused with status 404
    When "Otto Outsider" lists the project's blueprints
    Then the blueprints offered are:
      | source   | uid  |
      | built_in | boss |

  Scenario: Team admins remove items; projects keep their copies
    Given "Ada Admin" has saved the "Office" content type from "Head office" to the team library
    And "Ada Admin" has added the library's "Office" content type to the project "Branch"
    When "Mia Member" removes the "Office" content type from the library of team "Northwind"
    Then the request is refused with status 403
    When "Ada Admin" removes the "Office" content type from the library of team "Northwind"
    Then the request succeeds with status 204
    And the library of team "Northwind" is empty
    And the project "Branch" has a content type "office" titled "Office" at version 1

  Scenario: A content type's reusable blocks go to the library as ordinary block types
    Given the project has a reusable block "Media panel" with fields:
      """
      [{ "uid": "caption", "displayName": "Caption", "type": "text" }]
      """
    And the project has a content type "Article" with the reusable block "Media panel" as a block type
    And "Ada Admin" has saved the "Article" content type from "Head office" to the team library
    When "Ada Admin" adds the library's "Article" content type to the project "Branch"
    Then the request succeeds with status 201
    And the "article" content type of project "Branch" uses no reusable blocks
