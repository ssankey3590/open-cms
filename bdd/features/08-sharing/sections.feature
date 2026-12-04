Feature: Team sections
  Sections are the kinds of page writers add to flexible documents. They belong to the team
  and are shared by all its projects: every member can see them, team admins change them.
  Every flexible content type in the team's projects holds a copy of them, kept up to date:
  a change to a section gives each of those content types a new version, and asks to be
  confirmed first when it could hide values or make existing pages invalid.

  Background:
    Given a team "Northwind" with members:
      | name       | role   |
      | Ada Admin  | admin  |
      | Mia Member | member |
    And the team "Northwind" has the built-in sections
    And a project "Reports" in team "Northwind" with members:
      | name      | role  |
      | Ada Admin | owner |
    And the project has a flexible content type "Report"
    And a project "Proposals" in team "Northwind" with members:
      | name      | role   |
      | Ada Admin | owner  |
      | Ed Editor | editor |
    And the project has a flexible content type "Report"

  Scenario: Every new team starts with the built-in sections
    Given an org admin "Olga Orgadmin"
    When "Olga Orgadmin" sends POST "/api/teams" with:
      """
      { "name": "Eastwind" }
      """
    And the response's "id" is remembered as "new team"
    And "Olga Orgadmin" sends GET "/api/teams/{var:new team}/sections"
    Then the sections listed are "Text, Table, Diagram, Image, Key facts"

  Scenario: Any member of the team sees the sections; people outside it don't
    Given a user "Otto Outsider"
    When "Mia Member" lists the sections of team "Northwind"
    Then the sections listed are "Text, Table, Diagram, Image, Key facts"
    When "Otto Outsider" lists the sections of team "Northwind"
    Then the request is refused with status 404

  Scenario: Flexible content types offer the team's sections as pages
    Then the "report" content type of project "Proposals" offers the pages "Text, Table, Diagram, Image, Key facts"
    And the "report" content type of project "Reports" offers the pages "Text, Table, Diagram, Image, Key facts"

  Scenario: Only team admins change the sections
    When "Mia Member" creates the section "Risks" in team "Northwind"
    Then the request is refused with status 403

  Scenario: A new section reaches every flexible content type in the team's projects
    When "Ada Admin" creates the section "Risks" in team "Northwind"
    Then the request succeeds with status 201
    And the response contains:
      """
      { "uid": "risks", "title": "Risks", "titleField": "title", "version": 1,
        "fields": [{ "uid": "title", "displayName": "Page title" }, { "uid": "body", "type": "rich_text" }] }
      """
    And the "report" content type of project "Proposals" is at version 2
    And the "report" content type of project "Proposals" offers the pages "Text, Table, Diagram, Image, Key facts, Risks"
    And the "report" content type of project "Reports" is at version 2
    When "Ada Admin" sends GET "/api/projects/{project:Reports}/content-types/report/versions"
    Then the response contains:
      """
      [{ "version": 2, "reason": "sections_updated" }, { "version": 1 }]
      """

  Scenario: Team admins see which content types use the sections
    When "Ada Admin" sends GET "/api/teams/{team}/sections/text"
    Then the response contains:
      """
      { "uid": "text", "usedBy": [
        { "projectName": "Proposals", "uid": "report", "title": "Report" },
        { "projectName": "Reports", "uid": "report", "title": "Report" }
      ] }
      """
    When "Mia Member" sends GET "/api/teams/{team}/sections/text"
    Then the response contains:
      """
      { "uid": "text", "usedBy": null }
      """

  Scenario Outline: Sections hold nothing that belongs to one project
    When "Ada Admin" creates a section in team "Northwind" with:
      """
      { "title": "Odd page", "fields": [<field>] }
      """
    Then the section is refused because "<reason>"

    Examples:
      | field                                                                                                    | reason                                                     |
      | {"uid": "to", "displayName": "To", "type": "reference", "refTo": ["report"]}                             | it can’t link to one project’s entries                     |
      | {"uid": "address", "displayName": "Address", "type": "global_field", "globalFieldUid": "address"}        | it can’t use one project’s global fields                   |
      | {"uid": "parts", "displayName": "Parts", "type": "blocks", "blocks": []}                                 | A section can’t contain a blocks field                     |
      | {"uid": "notes", "displayName": "Notes", "type": "text", "localized": true}                              | Only top-level fields can be translatable                  |

  Scenario: A section's page title must be one of its fields
    When "Ada Admin" creates a section in team "Northwind" with:
      """
      { "title": "Notes", "titleField": "nope", "fields": [{ "uid": "text", "displayName": "Text", "type": "text" }] }
      """
    Then the section is refused because "There's no field \"nope\" in this block"

  Scenario: Each section has its own UID
    When "Ada Admin" creates the section "Text" in team "Northwind"
    Then the request is refused with status 409
    And the error message contains "A section with uid \"text\" already exists"

  Scenario: A change that could make existing pages invalid needs confirming
    Given "Ada Admin" has created the section "Risks" in team "Northwind"
    When "Ada Admin" changes the fields of section "Risks" in team "Northwind" to:
      """
      [
        { "uid": "title", "displayName": "Page title", "type": "text", "required": true },
        { "uid": "body", "displayName": "Text", "type": "rich_text" },
        { "uid": "owner", "displayName": "Owner", "type": "text", "required": true }
      ]
      """
    Then the request is refused with status 409 and code "breaking_changes"
    And the content types affected are "Proposals › Report, Reports › Report"
    And the changes to confirm include "Proposals › Report › Pages › Risks › Owner"
    And the "report" content type of project "Proposals" is at version 2
    When "Ada Admin" changes the fields of section "Risks" in team "Northwind", confirming any breaking changes, to:
      """
      [
        { "uid": "title", "displayName": "Page title", "type": "text", "required": true },
        { "uid": "body", "displayName": "Text", "type": "rich_text" },
        { "uid": "owner", "displayName": "Owner", "type": "text", "required": true }
      ]
      """
    Then the request succeeds
    And the section "Risks" of team "Northwind" is at version 2
    And the "report" content type of project "Proposals" is at version 3
    And the "Risks" pages of the "report" content type in project "Proposals" have the fields "title, body, owner"

  Scenario: A change that would make a content type invalid is refused
    When "Ada Admin" creates the section "Huge" in team "Northwind" with 240 text fields
    Then the request is refused with status 400 and code "invalid_sections"
    And the sections of team "Northwind" are "Text, Table, Diagram, Image, Key facts"

  Scenario: Removing a section keeps its pages in drafts, but not past review
    Given "Ada Admin" has created the section "Risks" in team "Northwind"
    And "Ada Admin" has created a "Report" entry with:
      """
      { "title": "Q3", "pages": [{ "_block": "risks", "title": "Flood", "body": null }] }
      """
    When "Ada Admin" removes the section "Risks" from team "Northwind"
    Then the request is refused with status 409 and code "breaking_changes"
    When "Ada Admin" removes the section "Risks" from team "Northwind", confirming any breaking changes
    Then the request succeeds with status 204
    And the "report" content type of project "Proposals" offers the pages "Text, Table, Diagram, Image, Key facts"
    When "Ada Admin" saves the entry "Q3" with:
      """
      { "title": "Q3", "pages": [{ "_block": "risks", "title": "Flood", "body": null }] }
      """
    Then the request succeeds
    When "Ada Admin" moves the entry "Q3" to "in review"
    Then the request is refused with status 400 and code "invalid_entry"

  Scenario: Moving a section's field takes its values along, in every project
    Given "Ada Admin" has created a section in team "Northwind" with:
      """
      {
        "title": "Risks", "titleField": "title",
        "fields": [
          { "uid": "title", "displayName": "Page title", "type": "text", "required": true },
          { "uid": "owner", "displayName": "Owner", "type": "text" },
          { "uid": "details", "displayName": "Details", "type": "group",
            "fields": [{ "uid": "note", "displayName": "Note", "type": "text" }] }
        ]
      }
      """
    And "Ada Admin" has created a "Report" entry with:
      """
      { "title": "Q1", "pages": [{ "_block": "risks", "title": "Flood", "owner": "Ada", "details": { "note": "Rivers" } }] }
      """
    And the project "Reports" is the current project
    And "Ada Admin" has created a "Report" entry with:
      """
      { "title": "Q2", "pages": [{ "_block": "risks", "title": "Fire", "owner": "Grace" }] }
      """
    When "Ada Admin" changes the fields of section "Risks" in team "Northwind", moving "owner" to "details.owner", to:
      """
      [
        { "uid": "title", "displayName": "Page title", "type": "text", "required": true },
        { "uid": "details", "displayName": "Details", "type": "group", "fields": [
          { "uid": "note", "displayName": "Note", "type": "text" },
          { "uid": "owner", "displayName": "Owner", "type": "text" }
        ] }
      ]
      """
    Then the request succeeds
    And the entry "Q1" in project "Proposals" has exactly the pages:
      """
      [{ "_block": "risks", "title": "Flood", "details": { "note": "Rivers", "owner": "Ada" } }]
      """
    And the entry "Q2" in project "Reports" has exactly the pages:
      """
      [{ "_block": "risks", "title": "Fire", "details": { "owner": "Grace" } }]
      """
