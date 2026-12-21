Feature: Projects
  A project is where content lives, and the boundary between teams' work. Team admins
  create projects and appoint their first owner. People see only the projects they're
  members of: anyone else is told the project doesn't exist, so its existence isn't
  revealed. Hierarchy precedence is Org > Team > Project: team admins have full admin
  access (including entries and content) on all their team's projects, team owners have full
  project owner access on all their team's projects, and org admins act as team owners and
  project owners across the whole organization.

  Background:
    Given a team "Docs" with members:
      | name        | role   |
      | Tara Admin  | admin  |
      | Mia Member  | member |
      | Olive Owner | member |

  Scenario: A team admin creates a project and becomes its owner
    When "Tara Admin" creates a project named "Field Guide" in team "Docs"
    Then the request succeeds with status 201
    And the response contains:
      """
      { "name": "Field Guide", "slug": "field-guide", "teamId": "{team}", "description": "" }
      """
    And the project members are:
      | name       | role  |
      | Tara Admin | owner |
    When "Tara Admin" checks what they may do in the project
    Then the response contains:
      """
      { "role": "owner", "isTeamAdmin": true }
      """
    And the permissions listed include "roles.manage, project.delete, entries.read"

  Scenario: Appointing someone else as the first owner
    When "Tara Admin" creates a project named "Field Guide" in team "Docs" owned by "Olive Owner"
    Then the request succeeds with status 201
    And the project members are:
      | name        | role  |
      | Olive Owner | owner |

  Scenario: The first owner must be on the team
    Given a user "Otto Outsider"
    When "Tara Admin" creates a project named "Field Guide" in team "Docs" owned by "Otto Outsider"
    Then the request is refused with status 400
    And the error message contains "The owner must be a member of this team"

  Scenario: Team members can't create projects
    When "Mia Member" creates a project named "My own" in team "Docs"
    Then the request is refused with status 403

  Scenario: A project's slug is unique within its team
    Given a project "Field Guide" in team "Docs"
    And a team "Finance" with members:
      | name       | role  |
      | Tara Admin | admin |
    When "Tara Admin" creates a project named "Field Guide" in team "Docs"
    Then the request is refused with status 409
    When "Tara Admin" creates a project named "Field Guide" in team "Finance"
    Then the request succeeds with status 201

  Scenario: Team admins see every project of the team; members see their own
    Given a project "Handbook" in team "Docs" with members:
      | name        | role   |
      | Olive Owner | owner  |
      | Mia Member  | author |
    And a project "Budget" in team "Docs" with members:
      | name        | role  |
      | Olive Owner | owner |
    When "Tara Admin" lists the projects of team "Docs"
    Then the projects listed are:
      | name     | my role |
      | Budget   |         |
      | Handbook |         |
    When "Mia Member" lists the projects of team "Docs"
    Then the projects listed are:
      | name     | my role |
      | Handbook | author  |

  Scenario: Owners and admins change the project's name and description, never its slug
    Given a project "Handbook" in team "Docs" with members:
      | name        | role  |
      | Olive Owner | owner |
      | Mia Member  | admin |
    When "Mia Member" changes the project settings to:
      """
      { "name": "Staff Handbook", "description": "Policies for everyone", "slug": "staff" }
      """
    Then the request succeeds
    And the response contains:
      """
      { "name": "Staff Handbook", "description": "Policies for everyone", "slug": "handbook" }
      """

  Scenario: Editors can't change the project's settings
    Given a project "Handbook" in team "Docs" with members:
      | name        | role   |
      | Olive Owner | owner  |
      | Mia Member  | editor |
    When "Mia Member" changes the project settings to:
      """
      { "name": "Mine now" }
      """
    Then the request is refused with status 403

  Scenario Outline: People without access are told the project doesn't exist
    Given a project "Handbook" in team "Docs" with members:
      | name        | role  |
      | Olive Owner | owner |
    And a team "Finance" with members:
      | name        | role  |
      | Fred Finance | owner |
    When "<who>" sends GET "/api/projects/{project:Handbook}<path>"
    Then the request is refused with status 404
    And the error message contains "Project not found"

    Examples:
      | who          | path     |
      | Mia Member   |          |
      | Mia Member   | /members |
      | Fred Finance |          |
      | Fred Finance | /entries |

  Scenario: A project that doesn't exist looks the same
    When "Mia Member" sends GET "/api/projects/0123456789abcdef01234567"
    Then the request is refused with status 404
    And the error message contains "Project not found"

  Scenario: Members see their role and what it lets them do
    Given a project "Handbook" in team "Docs" with members:
      | name        | role   |
      | Olive Owner | owner  |
      | Mia Member  | editor |
    When "Mia Member" checks what they may do in the project
    Then the response contains:
      """
      { "role": "editor", "roleName": "Editor", "isTeamAdmin": false }
      """
    And the permissions listed include "entries.read, entries.update.any, entries.approve"
    And the permissions listed don't include "members.manage, settings.manage, audit.read, entries.publish.any"

  Scenario: Team admins have full project admin access on projects they aren't members of
    Given a project "Handbook" in team "Docs" with members:
      | name        | role  |
      | Olive Owner | owner |
    When "Tara Admin" checks what they may do in the project
    Then the response contains:
      """
      { "role": null, "isTeamAdmin": true, "isTeamOwner": false, "isOrgAdmin": false }
      """
    And the permissions listed include "members.manage, settings.manage, audit.read, entries.read, entries.update.any, entries.delete.any, content_types.manage"
    And the permissions listed don't include "roles.manage, project.delete"
    When "Tara Admin" sends GET "/api/projects/{project}/members"
    Then the request succeeds
    When "Tara Admin" sends GET "/api/projects/{project}/audit"
    Then the request succeeds
    When "Tara Admin" changes the project settings to:
      """
      { "description": "Looked after by the team" }
      """
    Then the request succeeds
    When "Tara Admin" sends GET "/api/projects/{project}/entries"
    Then the request succeeds

  Scenario: Org admins have full project owner access on every project, even when not on the team
    Given an org admin "Ada Admin"
    And a project "Handbook" in team "Docs" with members:
      | name        | role  |
      | Olive Owner | owner |
    When "Ada Admin" checks what they may do in the project
    Then the response contains:
      """
      { "role": null, "isTeamAdmin": true, "isTeamOwner": true, "isOrgAdmin": true }
      """
    And the permissions listed include "entries.read, entries.update.any, entries.delete.any, content_types.manage, roles.manage, project.delete"
    When "Ada Admin" sends GET "/api/projects/{project}/entries"
    Then the request succeeds
