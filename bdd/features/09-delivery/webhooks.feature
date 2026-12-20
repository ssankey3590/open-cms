Feature: Webhooks
  A webhook tells another system when something happens, such as an entry being published,
  by sending it a signed JSON request. Requests are sent in the background once the change
  is saved, retried a few times when they fail, and listed with how they went. Webhook URLs
  must be public addresses, so a webhook can't reach the internal network.

  Background:
    Given a project "Shop" with members:
      | name          | role      |
      | Olive Owner   | owner     |
      | Pia Publisher | publisher |
    And the project has a content type "Product" with fields:
      | uid   | name  | type   | required |
      | title | Title | text   | yes      |
      | price | Price | number | yes      |
    And "Olive Owner" has created a "Product" entry with:
      """
      { "title": "Mug", "price": 5 }
      """
    And a webhook receiver is listening

  Scenario: Adding a webhook shows its secret once
    When "Olive Owner" adds a webhook "Website rebuild" for "entry.published, entry.unpublished"
    Then the request succeeds with status 201
    And the response contains:
      """
      { "name": "Website rebuild", "url": "{var:receiver url}", "events": ["entry.published", "entry.unpublished"], "environments": [], "enabled": true }
      """
    And the webhook secret starts with "whsec_" and is shown only this once

  Scenario: Publishing sends a signed event once the job worker runs
    Given "Olive Owner" has added a webhook "Website rebuild" for "entry.published"
    When "Pia Publisher" publishes the entry "Mug" to "production"
    Then the receiver has received 0 requests
    And the webhook's deliveries are:
      | event           | status  | attempts |
      | entry.published | pending | 0        |
    When the job worker runs
    Then the receiver has received 1 request
    And the receiver's last request is the event "entry.published" with:
      """
      { "projectId": "{project}", "data": { "environment": "production", "entry": { "id": "{entry:Mug}", "contentType": "product", "title": "Mug", "version": 1, "fields": { "title": "Mug", "price": 5 } } } }
      """
    And the receiver's last request is signed with the webhook's secret
    And the webhook's deliveries are:
      | event           | status    | attempts | responseStatus |
      | entry.published | succeeded | 1        | 204            |

  Scenario: A webhook can be limited to some environments
    When "Olive Owner" adds a webhook "Live site" for "entry.published" in "production"
    And "Olive Owner" publishes the entry "Mug" to "staging, production"
    And the job worker runs
    Then the receiver has received 1 request
    And the receiver's last request is the event "entry.published" with:
      """
      { "data": { "environment": "production" } }
      """

  Scenario: Only the events chosen are sent
    Given "Olive Owner" has added a webhook "Cleanup" for "entry.deleted"
    When "Olive Owner" publishes the entry "Mug" to "production"
    And the job worker runs
    Then the receiver has received 0 requests
    When "Olive Owner" sends DELETE "/api/projects/{project}/entries/{entry:Mug}"
    And the job worker runs
    Then the receiver has received 0 requests
    When "Olive Owner" sends DELETE "/api/projects/{project}/trash/{entry:Mug}"
    And the job worker runs
    Then the receiver has received 1 request
    And the receiver's last request is the event "entry.deleted" with:
      """
      { "data": { "entry": { "id": "{entry:Mug}", "title": "Mug" } } }
      """

  Scenario: Moving a published entry to the Trash sends an unpublished event per environment
    Given "Olive Owner" has added a webhook "Website rebuild" for "entry.unpublished"
    And the entry "Mug" has been published to "production"
    When "Olive Owner" deletes the entry "Mug"
    And the job worker runs
    Then the receiver has received 1 request
    And the receiver's last request is the event "entry.unpublished" with:
      """
      { "data": { "environment": "production", "entry": { "id": "{entry:Mug}", "title": "Mug" } } }
      """

  Scenario: Workflow changes are sent too
    Given "Olive Owner" has added a webhook "Review board" for "entry.workflow_changed"
    When "Olive Owner" moves the entry "Mug" to "in review"
    And the job worker runs
    Then the receiver's last request is the event "entry.workflow_changed" with:
      """
      { "data": { "from": "draft", "to": "in_review", "entry": { "title": "Mug" } } }
      """

  Scenario: Failed deliveries are retried
    Given "Olive Owner" has added a webhook "Website rebuild" for "entry.published"
    And the webhook receiver fails the next 1 request
    When "Olive Owner" publishes the entry "Mug" to "production"
    And the job worker runs
    Then the webhook's deliveries are:
      | event           | status  | attempts | responseStatus | error    |
      | entry.published | pending | 1        | 500            | HTTP 500 |
    When the next retry comes due
    And the job worker runs
    Then the receiver has received 2 requests
    And the webhook's deliveries are:
      | event           | status    | attempts | responseStatus |
      | entry.published | succeeded | 2        | 204            |

  Scenario: After five failed attempts a delivery is given up
    Given "Olive Owner" has added a webhook "Website rebuild" for "entry.published"
    And the webhook receiver fails the next 10 requests
    When "Olive Owner" publishes the entry "Mug" to "production"
    And the job worker keeps retrying until it gives up
    Then the receiver has received 5 requests
    And the webhook's deliveries are:
      | event           | status | attempts | responseStatus |
      | entry.published | failed | 5        | 500            |

  Scenario: Sending a test
    Given "Olive Owner" has added a webhook "Website rebuild" for "entry.published"
    When "Olive Owner" sends the webhook a test
    Then the request succeeds with status 202
    When the job worker runs
    Then the receiver's last request is the event "ping" with:
      """
      { "data": { "message": "A test from OpenCMS" } }
      """
    And the receiver's last request is signed with the webhook's secret

  Scenario: Rotating the secret signs later requests with the new one
    Given "Olive Owner" has added a webhook "Website rebuild" for "entry.published"
    When "Olive Owner" rotates the webhook's secret
    And "Olive Owner" sends the webhook a test
    And the job worker runs
    Then the receiver's last request is signed with the webhook's secret
    And the receiver's last request isn't signed with the old secret

  Scenario: A webhook that is turned off isn't called
    Given "Olive Owner" has added a webhook "Website rebuild" for "entry.published"
    When "Olive Owner" turns the webhook off
    And "Olive Owner" publishes the entry "Mug" to "production"
    And the job worker runs
    Then the receiver has received 0 requests

  Scenario Outline: Webhooks that are refused
    When "Olive Owner" adds a webhook "Bad" calling "<url>" for "<events>"
    Then the request is refused with status 400
    And the error message contains "<message>"

    Examples:
      | url                            | events          | message                         |
      | hooks.example.com/opencms       | entry.published | Enter a full URL                |
      | ftp://hooks.example.com/opencms | entry.published | Use an http:// or https:// URL  |
      | https://me:pw@example.com/hook | entry.published | credentials in the URL          |

  Scenario: Webhooks are for events OpenCMS sends, in environments the project has
    When "Olive Owner" adds a webhook "No events" calling "https://hooks.example.com/x" for ""
    Then the request is refused with status 400
    When "Olive Owner" adds a webhook "Bad" calling "https://hooks.example.com/x" for "entry.exploded"
    Then the request is refused with status 400
    When "Olive Owner" adds a webhook "Moon" for "entry.published" in "moon"
    Then the request is refused with status 400
    And the error message contains "No such environment: moon"

  Scenario Outline: Webhook URLs must be public addresses
    Given webhooks may only call public addresses
    When "Olive Owner" adds a webhook "Internal" calling "<url>" for "entry.published"
    Then the request is refused with status 400
    And the error message contains "The URL must point to a public address"

    Examples:
      | url                                     |
      | http://127.0.0.1:8080/hook              |
      | http://localhost:3001/hook              |
      | http://10.0.0.5/hook                    |
      | http://192.168.1.10/hook                |
      | http://169.254.169.254/latest/meta-data |
      | http://[::1]/hook                       |
      | http://[::ffff:10.0.0.1]/hook           |

  Scenario: A public URL is accepted
    Given webhooks may only call public addresses
    When "Olive Owner" adds a webhook "Website" calling "https://hooks.example.com/opencms" for "entry.published"
    Then the request succeeds with status 201

  Scenario: A webhook is never sent to a private address
    Given "Olive Owner" has added a webhook "Website rebuild" for "entry.published"
    And webhooks may only call public addresses
    When "Olive Owner" publishes the entry "Mug" to "production"
    And the job worker runs
    Then the receiver has received 0 requests
    And the webhook's deliveries are:
      | event           | status  | attempts | error                                  |
      | entry.published | pending | 1        | The URL must point to a public address |

  Scenario: Only people who manage webhooks see and add them
    When "Pia Publisher" adds a webhook "Mine" for "entry.published"
    Then the request is refused with status 403
    When "Pia Publisher" sends GET "/api/projects/{project}/webhooks"
    Then the request is refused with status 403

  Scenario: A webhook can be limited to specific content types
    Given the project has a content type "Article" with fields:
      | uid   | name  | type | required |
      | title | Title | text | yes      |
    And "Olive Owner" has created an "Article" entry with:
      """
      { "title": "Launch Notes" }
      """
    When "Olive Owner" adds a webhook "Articles only" for "entry.published" on content types "article"
    Then the request succeeds with status 201
    When "Olive Owner" publishes the entry "Mug" to "production"
    And the job worker runs
    Then the receiver has received 0 requests
    When "Olive Owner" publishes the entry "Launch Notes" to "production"
    And the job worker runs
    Then the receiver has received 1 request
    And the receiver's last request is the event "entry.published" with:
      """
      { "data": { "entry": { "contentType": "article", "title": "Launch Notes" } } }
      """

  Scenario: Custom HTTP headers are sent on deliveries and sensitive values are masked
    When "Olive Owner" adds a webhook "Deploy hook" for "entry.published" with headers:
      """
      { "Authorization": "Bearer secret-deploy-token", "X-Source": "opencms" }
      """
    Then the request succeeds with status 201
    And the response contains:
      """
      { "headers": { "Authorization": "••••••••", "X-Source": "opencms" } }
      """
    When "Olive Owner" sends the webhook a test
    And the job worker runs
    Then the receiver has received 1 request
    And the receiver's last request has header "Authorization" equal to "Bearer secret-deploy-token"
    And the receiver's last request has header "X-Source" equal to "opencms"
    And the receiver's last request is signed with the webhook's secret

  Scenario: Reserved and unsafe custom headers are refused
    When "Olive Owner" adds a webhook "Bad header" for "entry.published" with headers:
      """
      { "X-OpenCMS-Signature": "forged" }
      """
    Then the request is refused with status 400
    And the error message contains "reserved"

  Scenario: A past webhook delivery can be retried on demand
    Given "Olive Owner" has added a webhook "Website rebuild" for "entry.published"
    And the webhook receiver fails the next 1 request
    When "Olive Owner" sends the webhook a test
    And the job worker runs
    Then the receiver has received 1 request
    When "Olive Owner" retries the webhook's latest delivery
    Then the request succeeds with status 202
    When the job worker runs
    Then the receiver has received 2 requests
    And the receiver's last request is the event "ping" with:
      """
      { "data": { "message": "A test from OpenCMS" } }
      """

  Scenario: Asset uploads, updates and deletions emit webhook events
    Given "Olive Owner" has added a webhook "Asset sync" for "asset.uploaded, asset.updated, asset.deleted"
    When "Olive Owner" uploads "banner.png"
    And the job worker runs
    Then the receiver has received 1 request
    And the receiver's last request is the event "asset.uploaded" with:
      """
      { "data": { "filename": "banner.png", "kind": "image", "contentType": "image/png", "version": 1 } }
      """
    When "Olive Owner" gives "banner.png" the title "Hero Banner" and the alt text "Banner"
    And the job worker runs
    Then the receiver has received 2 requests
    And the receiver's last request is the event "asset.updated" with:
      """
      { "data": { "filename": "banner.png", "version": 1 } }
      """
    When "Olive Owner" deletes the file "banner.png"
    And the job worker runs
    Then the receiver has received 3 requests
    And the receiver's last request is the event "asset.deleted" with:
      """
      { "data": { "filename": "banner.png", "version": 1 } }
      """

  Scenario: Sending out a content release emits a release.released event
    Given "Olive Owner" has added a webhook "Release notifier" for "release.released" in "production"
    When "Pia Publisher" creates the release "Spring launch" for "production"
    And "Pia Publisher" adds the entries "Mug" to the release "Spring launch" to publish
    And "Pia Publisher" sends out the release "Spring launch"
    And the job worker runs
    Then the receiver has received 1 request
    And the receiver's last request is the event "release.released" with:
      """
      { "data": { "name": "Spring launch", "environment": "production", "entries": 1 } }
      """
