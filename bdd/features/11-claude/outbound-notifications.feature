Feature: Outbound notification channels with Claude
  Claude can list, create, test, and delete Slack and Microsoft Teams notification channels
  through both the command-line client and the MCP server.

  Background:
    Given a team "Harbor" with members:
      | name        | role  |
      | Olive Owner | owner |
    And a project "Harbor Site" in team "Harbor" with members:
      | name        | role  |
      | Olive Owner | owner |
    And a webhook receiver is listening
    And "Olive Owner" has given Claude a personal access token

  Scenario: Managing notification channels from the command line
    When Claude runs `opencms.py create-notification-channel "Harbor Site" "Editorial Slack" --type slack {var:receiver url} --events review_requested,entry.published`
    Then the command succeeds
    And the command's output contains:
      """
      { "name": "Editorial Slack", "type": "slack", "enabled": true }
      """
    When Claude runs `opencms.py notification-channels "Harbor Site"`
    Then the command succeeds
    And the command's output contains:
      """
      [{ "name": "Editorial Slack", "type": "slack" }]
      """
    When Claude runs `opencms.py test-notification-channel "Harbor Site" "Editorial Slack"`
    Then the command succeeds
    And the command's output contains:
      """
      { "ok": true }
      """
    When Claude runs `opencms.py delete-notification-channel "Harbor Site" "Editorial Slack"`
    Then the command succeeds

  Scenario: Managing notification channels with the MCP tool
    When Claude Desktop calls the tool "opencms_notification_channels" with:
      """
      {
        "project": "Harbor Site",
        "action": "create",
        "name": "Ops Teams",
        "type": "teams",
        "webhook_url": "{var:receiver url}",
        "events": ["review_requested"]
      }
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      { "name": "Ops Teams", "type": "teams", "enabled": true }
      """
    When Claude Desktop calls the tool "opencms_notification_channels" with:
      """
      { "project": "Harbor Site", "action": "test", "channel": "Ops Teams" }
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      { "ok": true }
      """
    When Claude Desktop calls the tool "opencms_notification_channels" with:
      """
      { "project": "Harbor Site", "action": "delete", "channel": "Ops Teams" }
      """
    Then the tool call succeeds
