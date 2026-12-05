Feature: Scheduled publishing
  An entry can be published or unpublished later, at a time chosen in advance: a launch at
  9 o'clock, an offer that ends at midnight. Scheduling needs the same rights as doing it
  now. When the time comes, the entry is published as it's saved then, as the person who
  scheduled it, with the same webhooks as publishing by hand. If it can't be done then (the
  entry is incomplete, that person may no longer do it, the environment is gone), nothing is
  published and the scheduled action says why. Scheduled actions can be cancelled until
  they run, and moving the entry to the Trash cancels its own.

  Background:
    Given a project "Shop" with members:
      | name             | role        |
      | Olive Owner      | owner       |
      | Pia Publisher    | publisher   |
      | Andy Author      | author      |
      | Ann Author       | author      |
      | Cora Contributor | contributor |
    And the project has a content type "Product" with fields:
      | uid   | name  | type   | required |
      | title | Title | text   | yes      |
      | price | Price | number | yes      |
    And "Andy Author" has created a "Product" entry with:
      """
      { "title": "Mug", "price": 5 }
      """

  Scenario: A scheduled publish goes live when its time comes, with the entry as saved then
    When "Andy Author" schedules publishing the entry "Mug" to "production" in 2 hours
    Then the request succeeds with status 201
    And the upcoming scheduled actions are:
      | entry | action  | environment | scheduled by | in      |
      | Mug   | publish | production  | Andy Author  | 2 hours |
    When "Andy Author" saves the entry "Mug" with:
      """
      { "title": "Mug", "price": 6 }
      """
    And 1 hour goes by
    And the job worker runs
    Then the entry "Mug" isn't live anywhere
    When 1 hour goes by
    And the job worker runs
    Then the entry "Mug" is live in "production"
    And there are no upcoming scheduled actions
    And the recent scheduled actions are:
      | entry | action  | environment | status | reason |
      | Mug   | publish | production  | done   |        |
    Given a delivery token for the "production" environment
    When the website requests "/content-types/product/entries/{entry:Mug}"
    Then the response contains:
      """
      { "entry": { "version": 2, "fields": { "price": 6 } } }
      """
    And the project's audit log lists, newest first:
      | action               | by          | details                                               |
      | token.created        | Olive Owner |                                                       |
      | entry.published      | Andy Author | { "scheduled": true, "environments": ["production"] } |
      | entry.created        | Andy Author |                                                       |
      | content_type.created | Olive Owner |                                                       |

  Scenario: A scheduled unpublish takes the entry off that environment only
    Given the entry "Mug" has been published to "staging, production"
    When "Pia Publisher" schedules unpublishing the entry "Mug" from "production" in 24 hours
    And 24 hours go by
    And the job worker runs
    Then the entry "Mug" is live in "staging"

  Scenario: Scheduled publishing sends the same webhook as publishing by hand
    Given a webhook receiver is listening
    And "Olive Owner" has added a webhook "Website rebuild" for "entry.published"
    And "Andy Author" has scheduled publishing the entry "Mug" to "production" in 3 hours
    When 3 hours go by
    And the job worker runs
    Then the receiver has received 1 request
    And the receiver's last request is the event "entry.published" with:
      """
      { "data": { "environment": "production", "entry": { "id": "{entry:Mug}", "title": "Mug" } } }
      """

  Scenario: The time has to be in the future, within a year
    When "Andy Author" schedules publishing the entry "Mug" to "production" in -1 hours
    Then the request is refused with status 400
    And the error message contains "Pick a time in the future"
    When "Andy Author" schedules publishing the entry "Mug" to "production" in 9000 hours
    Then the request is refused with status 400
    And the error message contains "Pick a time within a year"
    When "Andy Author" schedules publishing the entry "Mug" to "moon" in 2 hours
    Then the request is refused with status 400
    And the error message contains "No such environment: moon"
    And there are no upcoming scheduled actions

  Scenario Outline: Scheduling needs the same rights as doing it now
    When "<person>" schedules publishing the entry "Mug" to "production" in 2 hours
    Then the request <outcome>

    Examples:
      | person           | outcome                    |
      | Andy Author      | succeeds                   |
      | Pia Publisher    | succeeds                   |
      | Ann Author       | is refused with status 403 |
      | Cora Contributor | is refused with status 403 |

  Scenario: An incomplete entry isn't published, and the scheduled action says why
    Given "Andy Author" has created a "Product" entry with:
      """
      { "title": "Half done" }
      """
    And "Andy Author" has scheduled publishing the entry "Half done" to "production" in 1 hour
    When 1 hour goes by
    And the job worker runs
    Then the entry "Half done" isn't live anywhere
    And the recent scheduled actions are:
      | entry     | action  | environment | status | reason                                                                    |
      | Half done | publish | production  | failed | Fill in the required fields and fix the errors first (price: Required)    |

  Scenario: The scheduler's rights are checked again when the time comes
    Given "Andy Author" has scheduled publishing the entry "Mug" to "production" in 1 hour
    And "Olive Owner" changes the project role of "Andy Author" to contributor
    When 1 hour goes by
    And the job worker runs
    Then the entry "Mug" isn't live anywhere
    And the recent scheduled actions are:
      | entry | action  | environment | status | reason                                     |
      | Mug   | publish | production  | failed | Andy Author may no longer publish this entry |

  Scenario: A scheduled action fails if its environment has been deleted
    Given "Pia Publisher" has scheduled publishing the entry "Mug" to "staging" in 1 hour
    And "Olive Owner" deletes the environment "staging"
    When 1 hour goes by
    And the job worker runs
    Then the recent scheduled actions are:
      | entry | action  | environment | status | reason                                   |
      | Mug   | publish | staging     | failed | The environment “staging” no longer exists |

  Scenario: Cancelling a scheduled action before it runs
    Given "Andy Author" has scheduled publishing the entry "Mug" to "production" in 2 hours
    When "Andy Author" cancels the scheduled action for the entry "Mug"
    Then the request succeeds
    And there are no upcoming scheduled actions
    And the recent scheduled actions are:
      | entry | action  | environment | status    | reason |
      | Mug   | publish | production  | cancelled |        |
    When 2 hours go by
    And the job worker runs
    Then the entry "Mug" isn't live anywhere

  Scenario Outline: Who may cancel: whoever scheduled it, or someone who may do it to any entry
    Given "Andy Author" has scheduled publishing the entry "Mug" to "production" in 2 hours
    When "<person>" cancels the scheduled action for the entry "Mug"
    Then the request <outcome>

    Examples:
      | person        | outcome                    |
      | Andy Author   | succeeds                   |
      | Pia Publisher | succeeds                   |
      | Ann Author    | is refused with status 403 |

  Scenario: An action that has already run can't be cancelled
    Given "Andy Author" has scheduled publishing the entry "Mug" to "production" in 1 hour
    And 1 hour goes by
    And the job worker runs
    When "Andy Author" cancels the last scheduled action
    Then the request is refused with status 409 and code "not_scheduled"

  Scenario: Moving an entry to the Trash cancels its scheduled actions
    Given "Andy Author" has scheduled publishing the entry "Mug" to "production" in 2 hours
    When "Andy Author" deletes the entry "Mug"
    Then there are no upcoming scheduled actions
    And the recent scheduled actions are:
      | entry | action  | environment | status    | reason                           |
      | Mug   | publish | production  | cancelled | The entry was moved to the Trash |
    When "Andy Author" restores the entry "Mug" from the Trash
    And 2 hours go by
    And the job worker runs
    Then the entry "Mug" isn't live anywhere

  Scenario: Everyone who reads entries sees what's scheduled, soonest first
    Given "Pia Publisher" has created a "Product" entry with:
      """
      { "title": "Lamp", "price": 40 }
      """
    And "Pia Publisher" has scheduled publishing the entry "Lamp" to "production" in 5 hours
    And "Andy Author" has scheduled publishing the entry "Mug" to "production" in 2 hours
    When "Cora Contributor" lists the scheduled actions
    Then the upcoming scheduled actions are:
      | entry | action  | environment | scheduled by  | in      |
      | Mug   | publish | production  | Andy Author   | 2 hours |
      | Lamp  | publish | production  | Pia Publisher | 5 hours |
    And the entry "Mug" has 1 upcoming scheduled action
