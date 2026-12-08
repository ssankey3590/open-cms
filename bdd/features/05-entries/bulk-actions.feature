Feature: Bulk actions
  Ticking entries in the entries list (or in the Trash) does one thing to all of them at once:
  publish or unpublish them, now or later, submit them for review, approve them, return them
  to draft or move them to the Trash; in the Trash, restore them or delete them forever. Each
  entry is handled on its own, with the same checks as doing it to that entry alone, so the
  ones that can be done are done and the rest are skipped with the reason. Up to 100 entries
  at a time.

  Background:
    Given a project "Launch" with members:
      | name             | role        |
      | Olive Owner      | owner       |
      | Cora Contributor | contributor |
      | Ava Author       | author      |
      | Eddie Editor     | editor      |
    And the project has a content type "Brief" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "code", "displayName": "Code", "type": "text", "unique": true },
        { "uid": "body", "displayName": "Body", "type": "multiline", "required": true }
      ]
      """
    And "Olive Owner" has created a "Brief" entry with:
      """
      { "title": "Alpha", "body": "Ready" }
      """
    And "Olive Owner" has created a "Brief" entry with:
      """
      { "title": "Beta", "body": "Ready" }
      """
    And "Olive Owner" has created a "Brief" entry titled "Gamma"

  Scenario: Publishing several entries at once skips the ones that aren't complete
    When "Olive Owner" selects the entries "Alpha, Beta, Gamma" and publishes them to "production"
    Then the request succeeds
    And the bulk results say "2 published, 1 skipped"
    And the bulk results are:
      | entry | done | reason                                                                |
      | Alpha | yes  |                                                                       |
      | Beta  | yes  |                                                                       |
      | Gamma | no   | Fill in the required fields and fix the errors first (body: Required) |
    And the entry "Alpha" is live in "production"
    And the entry "Beta" is live in "production"
    And the entry "Gamma" isn't live anywhere

  Scenario: Each entry is checked with the person's own rights
    Given "Ava Author" has created a "Brief" entry with:
      """
      { "title": "Mine", "body": "Ready" }
      """
    When "Ava Author" selects the entries "Mine, Alpha" and publishes them to "production"
    Then the bulk results are:
      | entry | done | reason                       |
      | Mine  | yes  |                              |
      | Alpha | no   | You can’t publish this entry |

  Scenario: Submitting, approving and returning entries to draft in bulk
    When "Cora Contributor" selects the entries "Alpha, Beta" and submits them for review
    Then the bulk results say "0 submitted for review, 2 skipped"
    And the bulk results are:
      | entry | done | reason                                 |
      | Alpha | no   | You can’t submit this entry for review |
      | Beta  | no   | You can’t submit this entry for review |
    When "Olive Owner" selects the entries "Alpha, Beta, Gamma" and submits them for review
    Then the bulk results say "2 submitted for review, 1 skipped"
    When "Eddie Editor" selects the entries "Alpha, Beta" and approves them
    Then the bulk results say "2 approved"
    And the entry "Alpha" has the stage "approved"
    And the entry "Beta" has the stage "approved"
    When "Eddie Editor" selects the entries "Alpha, Gamma" and returns them to draft
    Then the bulk results are:
      | entry | done | reason                                  |
      | Alpha | yes  |                                         |
      | Gamma | no   | An entry can't move from draft to draft |
    And the entry "Alpha" has the stage "draft"

  Scenario: Unpublishing skips entries that aren't live there
    Given the entry "Alpha" has been published to "production"
    When "Olive Owner" selects the entries "Alpha, Beta" and unpublishes them from "production"
    Then the bulk results are:
      | entry | done | reason                      |
      | Alpha | yes  |                             |
      | Beta  | no   | It isn’t live in production |
    And the entry "Alpha" isn't live anywhere

  Scenario: Scheduling publishing for later in bulk
    When "Olive Owner" selects the entries "Alpha, Beta" and schedules publishing them to "production" in 2 hours
    Then the bulk results say "2 scheduled to publish"
    And the upcoming scheduled actions are:
      | entry | action  | environment | scheduled by | in      |
      | Alpha | publish | production  | Olive Owner  | 2 hours |
      | Beta  | publish | production  | Olive Owner  | 2 hours |
    And the entry "Alpha" isn't live anywhere

  Scenario: Moving entries to the Trash, restoring them and deleting them forever in bulk
    Given "Cora Contributor" has created a "Brief" entry titled "Cora's note"
    When "Cora Contributor" selects the entries "Cora's note, Alpha" and moves them to the Trash
    Then the bulk results are:
      | entry       | done | reason                      |
      | Cora's note | yes  |                             |
      | Alpha       | no   | You can’t delete this entry |
    When "Olive Owner" selects the entries "Alpha, Beta" and moves them to the Trash
    Then the bulk results say "2 moved to the Trash"
    When "Olive Owner" opens the Trash
    Then the Trash lists:
      | title       |
      | Beta        |
      | Alpha       |
      | Cora's note |
    When "Cora Contributor" selects the entries "Cora's note, Alpha" in the Trash and restores them
    Then the bulk results are:
      | entry       | done | reason                       |
      | Cora's note | yes  |                              |
      | Alpha       | no   | You can’t restore this entry |
    And the entry "Cora's note" has the stage "draft"
    When "Eddie Editor" selects the entries "Alpha, Beta" in the Trash and deletes them forever
    Then the bulk results say "2 deleted forever"
    And the entry "Alpha" is gone for good
    And the entry "Beta" is gone for good

  Scenario: Restoring skips an entry whose unique value another entry has taken meanwhile
    Given "Olive Owner" has created a "Brief" entry with:
      """
      { "title": "Delta", "code": "D-1" }
      """
    And "Olive Owner" has deleted the entry "Delta"
    And "Olive Owner" has created a "Brief" entry with:
      """
      { "title": "Delta again", "code": "d-1" }
      """
    When "Olive Owner" selects the entries "Delta" in the Trash and restores them
    Then the bulk results say "0 restored, 1 skipped"
    And the bulk results are:
      | entry | done | reason                                                                 |
      | Delta | no   | Its Code "D-1" is now used by "Delta again". Change one of them first. |
    And the bulk result for "Delta" has the code "unique_conflict"

  Scenario: The audit log records each entry, marked as done in bulk
    When "Olive Owner" selects the entries "Alpha, Beta" and publishes them to "production"
    Then the audit records "entry.published" of the entries "Alpha, Beta" say they were done in bulk

  Scenario: Websites hear about each entry
    Given a webhook receiver is listening
    And "Olive Owner" has added a webhook "Site" for "entry.published"
    When "Olive Owner" selects the entries "Alpha, Beta" and publishes them to "production"
    And the job worker runs
    Then the receiver has received 2 requests

  Scenario: At most 100 entries at a time
    When "Olive Owner" moves 101 entries to the Trash at once
    Then the request is refused with status 400

  Scenario: Publishing needs environments to publish to
    When "Olive Owner" sends POST "/api/projects/{project}/entries/bulk" with:
      """
      { "action": "publish", "entryIds": ["{entry:Alpha}"] }
      """
    Then the request is refused with status 400
    And the error message contains "Choose the environments to publish to"
