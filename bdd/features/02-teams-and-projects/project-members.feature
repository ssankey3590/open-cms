Feature: Project members
  People join a project from its team, with a role that decides what they can do. Owners
  and admins manage members, but only owners and team admins appoint, demote or remove
  owners. A project always keeps at least one owner, even when two owners change each
  other's roles at the same moment.

  Background:
    Given a team "Docs" with members:
      | name          | role   |
      | Tara Admin    | admin  |
      | Nora Newcomer | member |
    And a project "Handbook" in team "Docs" with members:
      | name        | role   |
      | Olive Owner | owner  |
      | Adam Admin  | admin  |
      | Eddie Editor | editor |

  Scenario: Adding someone from the team
    When "Adam Admin" adds "Nora Newcomer" to the project as an author
    Then the request succeeds with status 201
    And the project members are:
      | name          | role   |
      | Olive Owner   | owner  |
      | Adam Admin    | admin  |
      | Eddie Editor  | editor |
      | Nora Newcomer | author |

  Scenario: Members are listed from owners down
    When "Eddie Editor" sends GET "/api/projects/{project}/members"
    Then the response contains:
      """
      [
        { "user": { "name": "Olive Owner" }, "role": "owner", "roleName": "Owner" },
        { "user": { "name": "Adam Admin" }, "role": "admin", "roleName": "Admin" },
        { "user": { "name": "Eddie Editor" }, "role": "editor", "roleName": "Editor" }
      ]
      """

  Scenario: People must be on the team first
    Given a user "Otto Outsider"
    When "Adam Admin" adds "Otto Outsider" to the project as an author
    Then the request is refused with status 400
    And the error message contains "Add this user to the team before adding them to a project."

  Scenario Outline: Additions that are refused
    When "Adam Admin" adds "<who>" to the project as <role>
    Then the request is refused with status <status>

    Examples:
      | who           | role       | status |
      | Eddie Editor  | an author  | 409    |
      | Nora Newcomer | a overlord | 400    |

  Scenario: Changing someone's role
    When "Adam Admin" changes the project role of "Eddie Editor" to publisher
    Then the request succeeds
    And the project members are:
      | name         | role      |
      | Olive Owner  | owner     |
      | Adam Admin   | admin     |
      | Eddie Editor | publisher |

  Scenario: Editors don't manage members
    When "Eddie Editor" adds "Nora Newcomer" to the project as a subscriber
    Then the request is refused with status 403
    When "Eddie Editor" changes the project role of "Adam Admin" to subscriber
    Then the request is refused with status 403
    When "Eddie Editor" removes "Adam Admin" from the project
    Then the request is refused with status 403

  Scenario: Removing someone
    When "Adam Admin" removes "Eddie Editor" from the project
    Then the request succeeds with status 204
    When "Eddie Editor" views the project "Handbook"
    Then the request is refused with status 404

  Scenario: Anyone can leave a project
    When "Eddie Editor" leaves the project
    Then the request succeeds with status 204
    And the project members are:
      | name        | role  |
      | Olive Owner | owner |
      | Adam Admin  | admin |

  Scenario: Admins can't appoint, demote or remove owners
    When "Adam Admin" adds "Nora Newcomer" to the project as an owner
    Then the request is refused with status 403
    And the error message contains "Only owners and team admins can appoint owners."
    When "Adam Admin" changes the project role of "Eddie Editor" to owner
    Then the request is refused with status 403
    When "Adam Admin" changes the project role of "Olive Owner" to editor
    Then the request is refused with status 403
    When "Adam Admin" removes "Olive Owner" from the project
    Then the request is refused with status 403
    And the error message contains "Only owners and team admins can remove owners."

  Scenario: Owners appoint other owners
    When "Olive Owner" changes the project role of "Eddie Editor" to owner
    Then the request succeeds
    When "Olive Owner" adds "Nora Newcomer" to the project as an owner
    Then the request succeeds with status 201
    And the project has exactly 3 owners

  Scenario: Team admins appoint and demote owners without being members
    When "Tara Admin" changes the project role of "Adam Admin" to owner
    Then the request succeeds
    When "Tara Admin" changes the project role of "Olive Owner" to editor
    Then the request succeeds
    And the project members are:
      | name         | role   |
      | Olive Owner  | editor |
      | Adam Admin   | owner  |
      | Eddie Editor | editor |

  Scenario Outline: The last owner stays
    When <change>
    Then the request is refused with status 409
    And the error message contains "A project must have at least one owner."
    And the project has exactly 1 owner

    Examples:
      | change                                                         |
      | "Olive Owner" changes the project role of "Olive Owner" to admin |
      | "Tara Admin" changes the project role of "Olive Owner" to admin  |
      | "Tara Admin" removes "Olive Owner" from the project              |
      | "Olive Owner" leaves the project                                 |

  Scenario: Two owners demoting each other at the same moment leave one owner
    Given "Eddie Editor" is an owner of the project
    When "Olive Owner" and "Eddie Editor" demote each other to admin at the same time
    Then one of the two changes succeeds and the other is refused with the message "A project must have at least one owner."
    And the project has exactly 1 owner

  Scenario: Clicking Add twice adds them once, with no error
    The form ignores clicks while it's sending (client/src/utils/submitting.ts); no browser.

    When "Adam Admin" clicks Add twice to add "Nora Newcomer" to the project as an author
    Then the form shows no error
    And the project members are:
      | name          | role   |
      | Olive Owner   | owner  |
      | Adam Admin    | admin  |
      | Eddie Editor  | editor |
      | Nora Newcomer | author |
