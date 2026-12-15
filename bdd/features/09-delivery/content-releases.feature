Feature: Content releases
  A release is a named set of entries that go out together to one environment: a product
  launch's pages, a campaign's offers, last season's items coming down. Each entry in it is
  either published or unpublished. A release goes all at once, now or at a time set in
  advance: every entry is checked first (the rights to publish or unpublish it, that it's
  complete and not in the Trash), and if any of them can't go, nothing goes and the release
  says why, entry by entry. People who manage releases (publishers and up) put them
  together and send them out, and need the rights to publish or unpublish every entry in it.

  Background:
    Given a project "Shop" with members:
      | name             | role        |
      | Olive Owner      | owner       |
      | Pia Publisher    | publisher   |
      | Andy Author      | author      |
      | Eddie Editor     | editor      |
    And the project has a content type "Product" with fields:
      | uid   | name  | type   | required |
      | title | Title | text   | yes      |
      | price | Price | number | yes      |
    And "Andy Author" has created a "Product" entry with:
      """
      { "title": "Mug", "price": 5 }
      """
    And "Andy Author" has created a "Product" entry with:
      """
      { "title": "Teapot", "price": 30 }
      """
    And "Andy Author" has created a "Product" entry with:
      """
      { "title": "Old kettle", "price": 12 }
      """

  Scenario: Putting a release together and sending it out
    Given the entry "Old kettle" has been published to "production"
    When "Pia Publisher" creates the release "Spring launch" for "production"
    Then the request succeeds with status 201
    When "Pia Publisher" adds the entries "Mug, Teapot" to the release "Spring launch" to publish
    And "Pia Publisher" adds the entries "Old kettle" to the release "Spring launch" to unpublish
    Then the release "Spring launch" holds:
      | entry      | action    |
      | Mug        | publish   |
      | Teapot     | publish   |
      | Old kettle | unpublish |
    And the release "Spring launch" says "2 to publish, 1 to unpublish"
    When "Pia Publisher" sends out the release "Spring launch"
    Then the request succeeds
    And the release "Spring launch" is "released"
    And the entry "Mug" is live in "production"
    And the entry "Teapot" is live in "production"
    And the entry "Old kettle" isn't live anywhere
    And the project's audit log lists, newest first:
      | action            | by            | details                                                                 |
      | release.released  | Pia Publisher | { "name": "Spring launch", "environment": "production", "entries": 3 }  |
      | entry.unpublished | Pia Publisher | { "release": "Spring launch", "environments": ["production"] }          |
      | entry.published   | Pia Publisher | { "release": "Spring launch", "environments": ["production"] }          |
      | entry.published   | Pia Publisher | { "release": "Spring launch", "environments": ["production"] }          |
      | release.created   | Pia Publisher | { "name": "Spring launch" }                                             |
      | entry.published   | Olive Owner   |                                                                         |
      | entry.created     | Andy Author   |                                                                         |
      | entry.created     | Andy Author   |                                                                         |
      | entry.created     | Andy Author   |                                                                         |
      | content_type.created | Olive Owner |                                                                       |

  Scenario: If one entry can't go, nothing goes, and the release says why
    Given "Andy Author" has created a "Product" entry with:
      """
      { "title": "Half done" }
      """
    And "Pia Publisher" has created the release "Spring launch" for "production" with the entries "Mug, Half done, Teapot" to publish
    When "Pia Publisher" sends out the release "Spring launch"
    Then the request is refused with status 409
    And the error message contains "Nothing was released: 1 entry needs attention"
    And the release "Spring launch" is "open"
    And the release "Spring launch" lists the problems:
      | entry     | reason                                                                 |
      | Half done | Fill in the required fields and fix the errors first (price: Required) |
    And the entry "Mug" isn't live anywhere
    And the entry "Teapot" isn't live anywhere
    When "Andy Author" saves the entry "Half done" with:
      """
      { "title": "Half done", "price": 8 }
      """
    And "Pia Publisher" sends out the release "Spring launch"
    Then the request succeeds
    And the entry "Half done" is live in "production"
    And the release "Spring launch" has no problems

  Scenario: An entry moved to the Trash is flagged and stops the release until it's taken out
    Given "Pia Publisher" has created the release "Spring launch" for "production" with the entries "Mug, Teapot" to publish
    And "Andy Author" has deleted the entry "Teapot"
    Then the release "Spring launch" holds:
      | entry  | action  | note              |
      | Mug    | publish |                   |
      | Teapot | publish | In the Trash      |
    When "Pia Publisher" sends out the release "Spring launch"
    Then the request is refused with status 409
    And the release "Spring launch" lists the problems:
      | entry  | reason                |
      | Teapot | The entry is in the Trash |
    When "Pia Publisher" takes the entry "Teapot" out of the release "Spring launch"
    And "Pia Publisher" sends out the release "Spring launch"
    Then the request succeeds
    And the entry "Mug" is live in "production"

  Scenario: Sending out a release needs the rights to publish every entry in it
    Given "Pia Publisher" has created the release "Spring launch" for "production" with the entries "Mug" to publish
    And "Olive Owner" limits the "publisher" role to no content types
    When "Pia Publisher" sends out the release "Spring launch"
    Then the request is refused with status 409
    And the release "Spring launch" lists the problems:
      | entry | reason                      |
      | Mug   | You can’t publish this entry |
    And the entry "Mug" isn't live anywhere

  Scenario Outline: Who manages releases
    When "<person>" creates the release "Spring launch" for "production"
    Then the request <outcome>

    Examples:
      | person        | outcome                    |
      | Olive Owner   | succeeds with status 201   |
      | Pia Publisher | succeeds with status 201   |
      | Eddie Editor  | is refused with status 403 |
      | Andy Author   | is refused with status 403 |

  Scenario: Everyone who reads entries sees the releases, and those holding an entry
    Given "Pia Publisher" has created the release "Spring launch" for "production" with the entries "Mug" to publish
    And "Pia Publisher" has created the release "Clearance" for "staging" with the entries "Old kettle" to publish
    When "Andy Author" lists the releases
    Then the request succeeds
    And the releases listed are:
      | name          | environment | status | summary      |
      | Clearance     | staging     | open   | 1 to publish |
      | Spring launch | production  | open   | 1 to publish |
    When "Andy Author" lists the releases holding the entry "Mug"
    Then the releases listed are:
      | name          | environment | status | summary      |
      | Spring launch | production  | open   | 1 to publish |

  Scenario: A release goes out at the time it's scheduled for, with the entries as saved then
    Given "Pia Publisher" has created the release "Spring launch" for "production" with the entries "Mug, Teapot" to publish
    When "Pia Publisher" schedules the release "Spring launch" in 2 hours
    Then the request succeeds
    And the release "Spring launch" is "scheduled"
    When "Andy Author" saves the entry "Mug" with:
      """
      { "title": "Mug", "price": 6 }
      """
    And 1 hour goes by
    And the job worker runs
    Then the entry "Mug" isn't live anywhere
    When 1 hour goes by
    And the job worker runs
    Then the release "Spring launch" is "released"
    And the entry "Teapot" is live in "production"
    Given a delivery token for the "production" environment
    When the website requests "/content-types/product/entries/{entry:Mug}"
    Then the response contains:
      """
      { "entry": { "version": 2, "fields": { "price": 6 } } }
      """

  Scenario: A scheduled release that can't go out stays open, says why and tells whoever scheduled it
    Given "Pia Publisher" has created the release "Spring launch" for "production" with the entries "Mug, Teapot" to publish
    And "Pia Publisher" has scheduled the release "Spring launch" in 1 hour
    And "Andy Author" has deleted the entry "Teapot"
    When 1 hour goes by
    And the job worker runs
    Then the release "Spring launch" is "open"
    And the entry "Mug" isn't live anywhere
    And the release "Spring launch" lists the problems:
      | entry  | reason                    |
      | Teapot | The entry is in the Trash |
    And "Pia Publisher" has 1 unread notification
    And the first notification of "Pia Publisher" says "The release “Spring launch” didn’t go out: Nothing was released: 1 entry needs attention"

  Scenario: Cancelling a scheduled release
    Given "Pia Publisher" has created the release "Spring launch" for "production" with the entries "Mug" to publish
    And "Pia Publisher" has scheduled the release "Spring launch" in 2 hours
    When "Pia Publisher" cancels the schedule of the release "Spring launch"
    Then the request succeeds
    And the release "Spring launch" is "open"
    When 2 hours go by
    And the job worker runs
    Then the entry "Mug" isn't live anywhere

  Scenario: Releases send the same webhooks as publishing by hand, one per entry
    Given a webhook receiver is listening
    And "Olive Owner" has added a webhook "Website rebuild" for "entry.published"
    And "Pia Publisher" has created the release "Spring launch" for "production" with the entries "Mug, Teapot" to publish
    When "Pia Publisher" sends out the release "Spring launch"
    And the job worker runs
    Then the receiver has received 2 requests

  Scenario: A release that has gone out can't be changed or sent again, but can be deleted
    Given "Pia Publisher" has created the release "Spring launch" for "production" with the entries "Mug" to publish
    And "Pia Publisher" has sent out the release "Spring launch"
    When "Pia Publisher" adds the entries "Teapot" to the release "Spring launch" to publish
    Then the request is refused with status 409
    And the error message contains "This release has already gone out"
    When "Pia Publisher" sends out the release "Spring launch"
    Then the request is refused with status 409
    When "Pia Publisher" deletes the release "Spring launch"
    Then the request succeeds
    And the entry "Mug" is live in "production"

  Scenario: An empty release can't be sent out, and an entry is in a release only once
    When "Pia Publisher" creates the release "Spring launch" for "production"
    And "Pia Publisher" sends out the release "Spring launch"
    Then the request is refused with status 400
    And the error message contains "Add entries to the release first"
    When "Pia Publisher" adds the entries "Mug" to the release "Spring launch" to publish
    And "Pia Publisher" adds the entries "Mug" to the release "Spring launch" to unpublish
    Then the release "Spring launch" holds:
      | entry | action    |
      | Mug   | unpublish |

  Scenario: Trying Add again after the entries didn't go in makes no second release
    The Add to release dialog keeps the release it made (client/src/utils/releaseAdder.ts); no browser.
    When "Pia Publisher" adds the entries "Mug, Teapot" to a new release "Spring launch" for "production" in the Add to release dialog, but the connection drops as the entries are sent
    Then the dialog shows the error "Failed to fetch"
    When "Pia Publisher" clicks Add again
    Then the dialog shows no error
    And there is 1 release named "Spring launch"
    And the release "Spring launch" holds:
      | entry  | action  |
      | Mug    | publish |
      | Teapot | publish |

  Scenario: A release needs a name and an environment of the project
    When "Pia Publisher" creates the release "   " for "production"
    Then the request is refused with status 400
    And the error message contains "Give the release a name"
    When "Pia Publisher" creates the release "Moon landing" for "moon"
    Then the request is refused with status 400
    And the error message contains "No such environment: moon"
