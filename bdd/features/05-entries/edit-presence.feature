Feature: Seeing who else has an entry open
  While an entry is open, the entry editor tells the server every few seconds that you're
  there, and whether you're editing (you changed something in the last minute). Everyone with
  the entry open sees who else is viewing or editing it. Before you type into an entry that
  someone else is editing, the editor warns you that whoever saves second gets a conflict, and
  lets you edit anyway. Closing the entry, or not being heard from for 45 seconds, takes you
  off the list.

  The warning is specified against the editor's own rules (packages/shared/src/presence.ts),
  with what the server answers each person.

  Background:
    Given a team "Harbor" with members:
      | name        | role  |
      | Olive Owner | owner |
    And a project "Launch" in team "Harbor" with members:
      | name           | role       |
      | Olive Owner    | owner      |
      | Eddie Editor   | editor     |
      | Ava Author     | author     |
      | Sam Subscriber | subscriber |
    And the project has a content type "Brief" with fields:
      | uid   | name  | type | required |
      | title | Title | text | yes      |
    And "Ava Author" has created a "Brief" entry titled "Kickoff"

  Scenario: Everyone with the entry open sees who else has it open, in the order they opened it
    Given "Sam Subscriber" has the entry "Kickoff" open
    When "Eddie Editor" opens the entry "Kickoff"
    Then the request succeeds
    And the people with the entry "Kickoff" open are:
      | name           | state   |
      | Sam Subscriber | viewing |
      | Eddie Editor   | viewing |
    And "Eddie Editor" sees "Sam Subscriber is viewing" above the entry
    And "Sam Subscriber" sees "Eddie Editor is viewing" above the entry

  Scenario: Someone changing the entry shows as editing, first in the list
    Given "Sam Subscriber" has the entry "Kickoff" open
    When "Eddie Editor" edits the entry "Kickoff"
    Then the people with the entry "Kickoff" open are:
      | name           | state   |
      | Eddie Editor   | editing |
      | Sam Subscriber | viewing |
    And "Sam Subscriber" sees "Eddie Editor is editing" above the entry

  Scenario: The editor warns before you type over someone else's edits
    Given "Eddie Editor" is editing the entry "Kickoff"
    When "Ava Author" opens the entry "Kickoff"
    Then the entry editor of "Ava Author" stops them before they type:
      """
      Eddie Editor is editing this entry right now. If you change it too, whoever saves second gets a conflict and has to load the other’s version.
      """
    When "Ava Author" chooses "Edit anyway"
    Then the entry editor of "Ava Author" warns them without stopping them

  Scenario: You're never stopped in the middle of your own edits
    Given "Ava Author" is editing the entry "Kickoff"
    When "Eddie Editor" edits the entry "Kickoff"
    Then the entry editor of "Ava Author" warns them without stopping them

  Scenario: No warning while the others are only viewing
    Given "Sam Subscriber" has the entry "Kickoff" open
    When "Ava Author" opens the entry "Kickoff"
    Then the entry editor of "Ava Author" shows no warning

  Scenario: Someone who can't change the entry only ever shows as viewing
    When "Sam Subscriber" edits the entry "Kickoff"
    Then the people with the entry "Kickoff" open are:
      | name           | state   |
      | Sam Subscriber | viewing |

  Scenario: A person with the entry open in two tabs shows once
    Given "Eddie Editor" has the entry "Kickoff" open
    When "Eddie Editor" edits the entry "Kickoff" in another tab
    Then the people with the entry "Kickoff" open are:
      | name         | state   |
      | Eddie Editor | editing |
    When "Eddie Editor" closes the entry "Kickoff" in the other tab
    Then the people with the entry "Kickoff" open are:
      | name         | state   |
      | Eddie Editor | viewing |

  Scenario: Closing the entry takes you off the list
    Given "Eddie Editor" is editing the entry "Kickoff"
    When "Eddie Editor" closes the entry "Kickoff"
    Then the request succeeds with status 204
    And no one has the entry "Kickoff" open

  Scenario: Signing out with the entry open takes you off the list at once
    Given "Eddie Editor" is editing the entry "Kickoff"
    When "Eddie Editor" signs out with the entry "Kickoff" open
    Then the request succeeds with status 200
    And no one has the entry "Kickoff" open

  Scenario: People not heard from for 45 seconds are gone
    Given "Eddie Editor" is editing the entry "Kickoff"
    And "Sam Subscriber" has the entry "Kickoff" open
    When "Eddie Editor" isn't heard from for 46 seconds
    Then the people with the entry "Kickoff" open are:
      | name           | state   |
      | Sam Subscriber | viewing |

  Scenario: People who can't see the entry can't see who has it open
    Given a user "Nina Outsider"
    And "Eddie Editor" has the entry "Kickoff" open
    When "Nina Outsider" asks who has the entry "Kickoff" open
    Then the request is refused with status 404
    When "Nina Outsider" opens the entry "Kickoff"
    Then the request is refused with status 404

  Scenario: Who had the entry open goes with it when it's deleted for good
    Given "Eddie Editor" has the entry "Kickoff" open
    When "Olive Owner" deletes the entry "Kickoff"
    And "Eddie Editor" asks who has the entry "Kickoff" open
    Then the request is refused with status 404
    When "Olive Owner" deletes the entry "Kickoff" forever
    Then no one is recorded with an entry open in the project
