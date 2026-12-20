Feature: Outbound notification channels
  A project can send workflow and publishing notifications to Slack or Microsoft Teams
  via incoming webhooks, with SSRF protection, test delivery, and per-event subscriptions.

  Background:
    Given a project "Editorial" with members:
      | name        | role  |
      | Olive Owner | owner |
    And a webhook receiver is listening

  Scenario: Creating, listing, testing, pausing, and deleting a Slack notification channel
    When "Olive Owner" sends POST "/api/projects/{project}/notification-channels" with:
      """
      {
        "name": "Editorial Slack",
        "type": "slack",
        "webhookUrl": "{var:receiver url}",
        "events": ["review_requested", "entry.published"]
      }
      """
    Then the request succeeds with status 201
    And the response's "id" is remembered as "channel"
    And the response contains:
      """
      { "name": "Editorial Slack", "type": "slack", "enabled": true }
      """
    When "Olive Owner" sends GET "/api/projects/{project}/notification-channels"
    Then the request succeeds with status 200
    And the response contains:
      """
      [{ "name": "Editorial Slack", "type": "slack", "enabled": true }]
      """
    When "Olive Owner" sends POST "/api/projects/{project}/notification-channels/{var:channel}/test"
    Then the request succeeds with status 200
    And the response contains:
      """
      { "ok": true }
      """
    And the receiver has received 1 request
    When "Olive Owner" sends PATCH "/api/projects/{project}/notification-channels/{var:channel}" with:
      """
      { "enabled": false }
      """
    Then the request succeeds with status 200
    And the response contains:
      """
      { "enabled": false }
      """
    When "Olive Owner" sends DELETE "/api/projects/{project}/notification-channels/{var:channel}"
    Then the request succeeds with status 204
