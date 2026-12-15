Feature: Environments
  An environment is a place entries are published to, such as a test site and the live
  one, so content can be checked before it goes live. Publishing to one environment doesn't
  affect the others, and each delivery token reads exactly one.

  Background:
    Given a project "Shop" with members:
      | name           | role       |
      | Olive Owner    | owner      |
      | Adam Admin     | admin      |
      | Pia Publisher  | publisher  |
      | Sam Subscriber | subscriber |
    And the project has a content type "Product" with fields:
      | uid   | name  | type | required |
      | title | Title | text | yes      |

  Scenario: New projects start with Development, Staging and Production
    When "Sam Subscriber" lists the project's environments
    Then the environments are:
      | uid         | name        | published |
      | development | Development | 0         |
      | staging     | Staging     | 0         |
      | production  | Production  | 0         |

  Scenario: Each environment shows how many entries are published to it
    Given "Olive Owner" has created a "Product" entry titled "Mug"
    And the entry "Mug" has been published to "staging, production"
    And "Olive Owner" has created a "Product" entry titled "Lamp"
    And the entry "Lamp" has been published to "staging"
    When "Pia Publisher" lists the project's environments
    Then the environments are:
      | uid         | name        | published |
      | development | Development | 0         |
      | staging     | Staging     | 2         |
      | production  | Production  | 1         |

  Scenario: Adding an environment
    When "Adam Admin" adds the environment "qa" named "QA"
    Then the request succeeds with status 201
    And the response contains:
      """
      { "uid": "qa", "name": "QA", "publishedCount": 0 }
      """
    When "Olive Owner" lists the project's environments
    Then the environments are:
      | uid         | name        | published |
      | development | Development | 0         |
      | staging     | Staging     | 0         |
      | production  | Production  | 0         |
      | qa          | QA          | 0         |

  Scenario Outline: Environment uids are lowercase letters, numbers and hyphens, and unique
    When "Olive Owner" adds the environment "<uid>" named "Test"
    Then the request is refused with status <status>

    Examples:
      | uid      | status |
      | QA       | 400    |
      | 2nd-site | 400    |
      | qa_site  | 400    |
      | staging  | 409    |

  Scenario: Renaming an environment keeps its uid, which websites and tokens use
    Given "Olive Owner" has created a "Product" entry titled "Mug"
    And the entry "Mug" has been published to "staging"
    And a delivery token for the "staging" environment
    When "Olive Owner" renames the environment "staging" to "Preview"
    Then the request succeeds
    And the response contains:
      """
      { "uid": "staging", "name": "Preview", "publishedCount": 1 }
      """
    When the website requests "/content-types/product/entries"
    Then the delivered entries are "Mug"

  Scenario: Renaming an environment that doesn't exist
    When "Olive Owner" renames the environment "moon" to "Moon"
    Then the request is refused with status 404

  Scenario: Deleting an environment unpublishes from it and revokes its tokens
    Given "Olive Owner" has created a "Product" entry titled "Mug"
    And the entry "Mug" has been published to "staging, production"
    And a delivery token for the "staging" environment
    When "Olive Owner" deletes the environment "staging"
    Then the request succeeds with status 204
    And the entry "Mug" is live in "production"
    When the website requests "/content-types/product/entries"
    Then the request is refused with status 401

  Scenario: The Delivery tab shows the deleted environment's tokens and webhooks gone at once
    The tab's lists reload as client/src/utils/delivery.ts says; no browser.

    Given a delivery token for the "staging" environment
    And a webhook receiver is listening
    And "Olive Owner" has added a webhook "Rebuild" for "entry.published" in "staging, production"
    And "Olive Owner" has the Delivery tab open
    Then the Delivery tab lists the delivery token "staging site"
    And the Delivery tab shows the webhook "Rebuild" for "entry.published · only staging, production"
    When "Olive Owner" deletes the environment "staging" on the Delivery tab
    Then the Delivery tab lists no delivery tokens
    And the Delivery tab shows the webhook "Rebuild" for "entry.published · only production"

  Scenario Outline: Only people who manage environments may change them
    When "<person>" adds the environment "qa" named "QA"
    Then the request is refused with status 403
    When "<person>" deletes the environment "staging"
    Then the request is refused with status 403

    Examples:
      | person         |
      | Pia Publisher  |
      | Sam Subscriber |

  Scenario: People outside the project don't learn it exists
    Given a user "Nick Outsider"
    When "Nick Outsider" lists the project's environments
    Then the request is refused with status 404
