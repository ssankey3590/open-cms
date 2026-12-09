Feature: Comments and mentions
  Everyone who can read an entry can discuss it right there: a comment starts a thread, on
  the whole entry or on one of its fields, and others reply in it. People edit or delete
  their own comments, and anyone in the conversation resolves a thread once it's settled (or
  reopens it). Writing @ and a project member's name (or email) mentions them: they get a
  notification, unless they turned mentions off. Comments go when their entry is deleted for
  good.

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
      | uid     | name    | type      | required |
      | title   | Title   | text      | yes      |
      | summary | Summary | multiline | no       |
    And "Ava Author" has created a "Brief" entry titled "Kickoff"

  Scenario: Starting a thread and replying to it
    When "Ava Author" comments on the entry "Kickoff":
      """
      Is the date final?
      """
    Then the request succeeds with status 201
    When "Sam Subscriber" replies to "Is the date final?" on the entry "Kickoff":
      """
      Yes, the 12th.
      """
    Then the request succeeds with status 201
    And the comments on the entry "Kickoff" are:
      | author         | comment            | reply | field | thread |
      | Ava Author     | Is the date final? | no    |       | open   |
      | Sam Subscriber | Yes, the 12th.     | yes   |       | open   |

  Scenario: Commenting on one field
    When "Eddie Editor" comments on the field "summary" of the entry "Kickoff":
      """
      Too long for the website.
      """
    Then the request succeeds with status 201
    And the response contains:
      """
      { "field": "summary", "fieldName": "Summary", "resolved": false, "comments": [{ "body": "Too long for the website.", "author": { "name": "Eddie Editor" } }] }
      """
    When "Eddie Editor" comments on the field "budget" of the entry "Kickoff":
      """
      What budget?
      """
    Then the request is refused with status 400 and code "unknown_field"

  Scenario: A comment needs some text
    When "Ava Author" comments on the entry "Kickoff" with nothing in it
    Then the request is refused with status 400 and code "invalid_comment"
    And the error message contains "Write a comment first"

  Scenario: People edit and delete only their own comments
    Given "Ava Author" has commented on the entry "Kickoff":
      """
      Draft is ready.
      """
    When "Ava Author" edits the comment "Draft is ready." on the entry "Kickoff" to "Draft is ready for review."
    Then the request succeeds
    And the comments on the entry "Kickoff" are:
      | author     | comment                    | edited |
      | Ava Author | Draft is ready for review. | yes    |
    When "Eddie Editor" edits the comment "Draft is ready for review." on the entry "Kickoff" to "Nope"
    Then the request is refused with status 403 and code "not_your_comment"
    When "Eddie Editor" deletes the comment "Draft is ready for review." on the entry "Kickoff"
    Then the request is refused with status 403 and code "not_your_comment"
    When "Ava Author" deletes the comment "Draft is ready for review." on the entry "Kickoff"
    Then the request succeeds with status 204
    And there are no comments on the entry "Kickoff"

  Scenario: Deleting the first comment of a thread keeps its replies
    Given "Ava Author" has commented on the entry "Kickoff":
      """
      Who signs this off?
      """
    And "Olive Owner" has replied to "Who signs this off?" on the entry "Kickoff":
      """
      I do.
      """
    When "Ava Author" deletes the comment "Who signs this off?" on the entry "Kickoff"
    Then the comments on the entry "Kickoff" are:
      | author      | comment         | reply |
      | Ava Author  | Comment deleted | no    |
      | Olive Owner | I do.           | yes   |
    When "Olive Owner" deletes the comment "I do." on the entry "Kickoff"
    Then there are no comments on the entry "Kickoff"

  Scenario: Resolving and reopening a thread
    Given "Ava Author" has commented on the entry "Kickoff":
      """
      Add the venue.
      """
    When "Sam Subscriber" resolves the thread "Add the venue." on the entry "Kickoff"
    Then the request succeeds
    And the response contains:
      """
      { "resolved": true, "resolvedBy": { "name": "Sam Subscriber" } }
      """
    And the entry "Kickoff" has 0 open comment threads
    When "Ava Author" reopens the thread "Add the venue." on the entry "Kickoff"
    Then the entry "Kickoff" has 1 open comment thread

  Scenario: Mentioning someone tells them
    When "Ava Author" comments on the entry "Kickoff":
      """
      @Eddie Editor can you check this? cc @olive.owner@example.com
      """
    Then the response contains:
      """
      { "comments": [{ "mentions": [{ "name": "Eddie Editor" }, { "name": "Olive Owner" }] }] }
      """
    And the notifications of "Eddie Editor" are:
      | notification                                       | read |
      | Ava Author mentioned you in a comment on “Kickoff” | no   |
    And the first notification of "Olive Owner" says "Ava Author mentioned you in a comment on “Kickoff”"
    And "Sam Subscriber" has no notifications

  Scenario: Only people of the project can be mentioned, and editing tells only the newly mentioned
    Given a user "Nina Outsider"
    And "Ava Author" has commented on the entry "Kickoff":
      """
      @Eddie Editor and @Nina Outsider, thoughts?
      """
    When "Ava Author" edits the comment "@Eddie Editor and @Nina Outsider, thoughts?" on the entry "Kickoff" to "@Eddie Editor and @Sam Subscriber, thoughts?"
    Then "Nina Outsider" has no notifications
    And "Eddie Editor" has 1 unread notification
    And "Sam Subscriber" has 1 unread notification

  Scenario: Mentions can be turned off
    Given "Eddie Editor" has changed their preferences to:
      """
      { "notifications": { "mentioned": false } }
      """
    When "Ava Author" comments on the entry "Kickoff":
      """
      @Eddie Editor please look
      """
    Then "Eddie Editor" has no notifications

  Scenario: The people who can be mentioned
    When "Ava Author" asks who can be mentioned on the entry "Kickoff"
    Then the request succeeds
    And the response contains:
      """
      [{ "name": "Ava Author" }, { "name": "Eddie Editor" }, { "name": "Olive Owner" }, { "name": "Sam Subscriber" }]
      """

  Scenario: People who can't see the entry can't see or add comments
    Given a user "Nina Outsider"
    And "Ava Author" has commented on the entry "Kickoff":
      """
      Internal only.
      """
    When "Nina Outsider" reads the comments on the entry "Kickoff"
    Then the request is refused with status 404

  Scenario: Comments go with the entry when it's deleted for good
    Given "Ava Author" has commented on the entry "Kickoff":
      """
      Bye.
      """
    When "Olive Owner" deletes the entry "Kickoff"
    And "Ava Author" reads the comments on the entry "Kickoff"
    Then the request is refused with status 404
    When "Olive Owner" restores the entry "Kickoff" from the Trash
    Then the comments on the entry "Kickoff" are:
      | author     | comment |
      | Ava Author | Bye.    |
    When "Olive Owner" deletes the entry "Kickoff"
    And "Olive Owner" deletes the entry "Kickoff" forever
    Then no comments are left in the project

  Scenario: The Trash's own clean-up deletes the comments too
    Given "Ava Author" has commented on the entry "Kickoff":
      """
      See you.
      """
    When "Olive Owner" deletes the entry "Kickoff"
    And 31 days go by
    And the job worker runs
    Then no comments are left in the project
