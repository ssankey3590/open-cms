Feature: Team members
  Team admins add people to their team, change their team roles and remove them. Team
  owners have every right an admin has, and they alone appoint, change or remove owners,
  so an admin can't make themselves owner. A team always keeps at least one owner.
  Organization administrators act as owner of every team.

  Background:
    Given a team "Docs" with members:
      | name       | role   |
      | Tess Owner | owner  |
      | Al Admin   | admin  |
      | Mia Member | member |
    And a user "Nora Newcomer"

  Scenario: A team admin adds someone, who joins as a member
    When "Al Admin" adds "Nora Newcomer" to team "Docs"
    Then the request succeeds with status 201
    And the members of team "Docs" are:
      | name          | role   |
      | Tess Owner    | owner  |
      | Al Admin      | admin  |
      | Mia Member    | member |
      | Nora Newcomer | member |

  Scenario: Every member sees who is on the team
    When "Mia Member" lists the members of team "Docs"
    Then the response contains:
      """
      [
        { "user": { "name": "Tess Owner" }, "teamRole": "team_owner" },
        { "user": { "name": "Al Admin" }, "teamRole": "team_admin" },
        { "user": { "name": "Mia Member" }, "teamRole": "member" }
      ]
      """

  Scenario: Members can't add people
    When "Mia Member" adds "Nora Newcomer" to team "Docs"
    Then the request is refused with status 403

  Scenario: People who are already members, or deactivated, can't be added
    Given a deactivated user "Gone Person"
    When "Al Admin" adds "Mia Member" to team "Docs"
    Then the request is refused with status 409
    When "Al Admin" adds "Gone Person" to team "Docs"
    Then the request is refused with status 400
    And the error message contains "User not found or inactive"

  Scenario: Team admins manage admins and members
    When "Al Admin" changes the team role of "Mia Member" in team "Docs" to admin
    Then the request succeeds
    When "Al Admin" adds "Nora Newcomer" to team "Docs" as a team admin
    Then the request succeeds with status 201
    When "Al Admin" removes "Mia Member" from team "Docs"
    Then the request succeeds with status 204
    And the members of team "Docs" are:
      | name          | role  |
      | Tess Owner    | owner |
      | Al Admin      | admin |
      | Nora Newcomer | admin |

  Scenario: Team admins can't appoint, change or remove owners
    When "Al Admin" adds "Nora Newcomer" to team "Docs" as a team owner
    Then the request is refused with status 403
    And the error message contains "Only team owners can appoint, change or remove team owners"
    When "Al Admin" changes the team role of "Al Admin" in team "Docs" to owner
    Then the request is refused with status 403
    When "Al Admin" changes the team role of "Tess Owner" in team "Docs" to member
    Then the request is refused with status 403
    When "Al Admin" removes "Tess Owner" from team "Docs"
    Then the request is refused with status 403
    And the members of team "Docs" are:
      | name       | role   |
      | Tess Owner | owner  |
      | Al Admin   | admin  |
      | Mia Member | member |

  Scenario: Team owners appoint, change and remove owners
    When "Tess Owner" changes the team role of "Al Admin" in team "Docs" to owner
    Then the request succeeds
    When "Tess Owner" adds "Nora Newcomer" to team "Docs" as a team owner
    Then the request succeeds with status 201
    When "Al Admin" changes the team role of "Nora Newcomer" in team "Docs" to admin
    Then the request succeeds
    When "Al Admin" removes "Tess Owner" from team "Docs"
    Then the request succeeds with status 204
    And the members of team "Docs" are:
      | name          | role   |
      | Al Admin      | owner  |
      | Mia Member    | member |
      | Nora Newcomer | admin  |

  Scenario: Org admins act as owner of every team
    Given an org admin "Ada Admin"
    When "Ada Admin" opens team "Docs"
    Then the response's "myRole" is "team_owner"
    When "Ada Admin" adds "Nora Newcomer" to team "Docs" as a team owner
    Then the request succeeds with status 201
    When "Ada Admin" changes the team role of "Tess Owner" in team "Docs" to admin
    Then the request succeeds

  Scenario Outline: A team's last owner can't step down or be removed
    Given an org admin "Ada Admin"
    When "<who>" changes the team role of "Tess Owner" in team "Docs" to admin
    Then the request is refused with status 409
    And the error message contains "A team needs an owner. Appoint another owner first."
    When "<who>" removes "Tess Owner" from team "Docs"
    Then the request is refused with status 409
    And the members of team "Docs" are:
      | name       | role   |
      | Tess Owner | owner  |
      | Al Admin   | admin  |
      | Mia Member | member |

    Examples:
      | who        |
      | Tess Owner |
      | Ada Admin  |

  Scenario: An owner steps down once there is another owner
    Given "Al Admin" is a team owner of "Docs"
    When "Tess Owner" changes the team role of "Tess Owner" in team "Docs" to member
    Then the request succeeds
    When "Al Admin" removes "Tess Owner" from team "Docs"
    Then the request succeeds with status 204
    And the members of team "Docs" are:
      | name       | role   |
      | Al Admin   | owner  |
      | Mia Member | member |

  Scenario: Changing the role of someone who isn't on the team
    When "Tess Owner" changes the team role of "Nora Newcomer" in team "Docs" to admin
    Then the request is refused with status 404

  Scenario: Removing someone from a team removes them from its projects
    Given a project "Handbook" in team "Docs" with members:
      | name       | role   |
      | Tess Owner | owner  |
      | Mia Member | editor |
    When "Al Admin" removes "Mia Member" from team "Docs"
    Then the request succeeds with status 204
    And the project members are:
      | name       | role  |
      | Tess Owner | owner |
    When "Mia Member" views the project "Handbook"
    Then the request is refused with status 404

  Scenario: A project's only owner can't be removed from the team
    Given a project "Handbook" in team "Docs" with members:
      | name       | role  |
      | Mia Member | owner |
    When "Al Admin" removes "Mia Member" from team "Docs"
    Then the request is refused with status 409
    And the error message contains "only owner of a project in this team"
    And the members of team "Docs" are:
      | name       | role   |
      | Tess Owner | owner  |
      | Al Admin   | admin  |
      | Mia Member | member |

  Scenario: Clicking Add member twice adds them once, with no error
    The form ignores clicks while it's sending (client/src/utils/submitting.ts); no browser.

    When "Al Admin" clicks Add member twice to add "Nora Newcomer" to team "Docs"
    Then the form shows no error
    And the members of team "Docs" are:
      | name          | role   |
      | Tess Owner    | owner  |
      | Al Admin      | admin  |
      | Mia Member    | member |
      | Nora Newcomer | member |
