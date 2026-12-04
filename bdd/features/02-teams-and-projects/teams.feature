Feature: Teams
  An organization is made of teams, and each team has its own projects. Organization
  administrators create teams; whoever they appoint becomes the team's first owner. People
  see the teams they belong to, and team admins keep the team's name and description up to
  date.

  Background:
    Given an org admin "Ada Admin"
    And a user "Tess Owner"

  Scenario: The creator becomes the team's first owner
    When "Ada Admin" creates a team named "Federal Programs!"
    Then the request succeeds with status 201
    And the response contains:
      """
      { "name": "Federal Programs!", "slug": "federal-programs", "description": "" }
      """
    And the members of team "Federal Programs!" are:
      | name      | role  |
      | Ada Admin | owner |

  Scenario: Appointing someone else as the first owner
    When "Ada Admin" creates a team named "Docs" owned by "Tess Owner"
    Then the request succeeds with status 201
    And the members of team "Docs" are:
      | name       | role  |
      | Tess Owner | owner |
    When "Tess Owner" lists their teams
    Then the teams listed are:
      | name | my role |
      | Docs | owner   |

  Scenario: The first owner must have an active account
    Given a deactivated user "Gone Person"
    When "Ada Admin" creates a team named "Docs" owned by "Gone Person"
    Then the request is refused with status 400
    And the error message contains "The team owner must be an active user"

  Scenario: Only org admins create teams
    Given a team "Docs" with members:
      | name       | role  |
      | Tess Owner | owner |
    When "Tess Owner" creates a team named "Another team"
    Then the request is refused with status 403

  Scenario Outline: Slugs are unique and URL-safe
    Given a team "Docs"
    When "Ada Admin" creates a team with:
      """
      <team>
      """
    Then the request is refused with status <status>

    Examples:
      | team                                       | status |
      | { "name": "Docs" }                         | 409    |
      | { "name": "Docs 2", "slug": "docs" }       | 409    |
      | { "name": "Docs 2", "slug": "Docs Two" }   | 400    |
      | { "name": "!!!" }                          | 400    |
      | { "name": "" }                             | 400    |

  Scenario: People see the teams they belong to; org admins see every team
    Given a team "Docs" with members:
      | name       | role   |
      | Tess Owner | owner  |
      | Mia Member | member |
    And a team "Finance" with members:
      | name       | role  |
      | Mia Member | admin |
    And a team "Legal"
    When "Mia Member" lists their teams
    Then the teams listed are:
      | name    | my role |
      | Docs    | member  |
      | Finance | admin   |
    When "Ada Admin" lists their teams
    Then the teams listed are:
      | name    | my role |
      | Docs    | owner   |
      | Finance | owner   |
      | Legal   | owner   |

  Scenario: A team is invisible to people outside it
    Given a team "Docs"
    And a user "Otto Outsider"
    When "Otto Outsider" lists their teams
    Then no teams are listed
    When "Otto Outsider" opens team "Docs"
    Then the request is refused with status 404

  Scenario: Members see the team and their own role
    Given a team "Docs" with members:
      | name       | role   |
      | Mia Member | member |
    When "Mia Member" opens team "Docs"
    Then the response contains:
      """
      { "name": "Docs", "slug": "docs", "myRole": "member" }
      """

  Scenario: Team admins change the team's name and description, never its slug
    Given a team "Docs" with members:
      | name     | role  |
      | Al Admin | admin |
    When "Al Admin" changes the settings of team "Docs" to:
      """
      { "name": "Documentation", "description": "Manuals and guides", "slug": "manuals" }
      """
    Then the request succeeds
    And the response contains:
      """
      { "name": "Documentation", "description": "Manuals and guides", "slug": "docs" }
      """

  Scenario: Members can't change the team's settings
    Given a team "Docs" with members:
      | name       | role   |
      | Mia Member | member |
    When "Mia Member" changes the settings of team "Docs" to:
      """
      { "name": "Mine now" }
      """
    Then the request is refused with status 403
