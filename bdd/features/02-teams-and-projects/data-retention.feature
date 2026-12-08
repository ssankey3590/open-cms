Feature: Data retention
  Some records only matter for a while: the job queue's finished jobs, webhook deliveries,
  finished scheduled actions and notifications. A clean-up runs every day and deletes them
  after a period: 7, 30, 90 and 90 days unless an org admin changes it. Exports and their files, the audit log and
  entries' history are kept forever until an org admin sets a period for them too; even then
  each entry keeps its latest 20 versions, however old. An export whose file has been cleaned
  up shows as expired: export the entry again for a new file. Only org admins see or change
  these settings, and every change is audited.

  Background:
    Given an org admin "Ada Admin"
    And a project "Launch" with members:
      | name        | role  |
      | Olive Owner | owner |
    And the project has a content type "Brief" with fields:
      | uid   | name  | type | required |
      | title | Title | text | yes      |
    And "Olive Owner" has created a "Brief" entry titled "Kickoff"

  Scenario: Each kind of record has a period, and some are kept forever
    When "Ada Admin" opens the data retention settings
    Then the request succeeds
    And the data retention settings are:
      | records                    | kept for |
      | Finished jobs              | 7 days   |
      | Webhook deliveries         | 30 days  |
      | Finished scheduled actions | 90 days  |
      | Exports                    | forever  |
      | Audit log                  | forever  |
      | Entry history              | forever  |
      | Notifications              | 90 days  |

  Scenario: Only org admins see or change the settings
    When "Olive Owner" opens the data retention settings
    Then the request is refused with status 403
    When "Olive Owner" sets the data retention to:
      """
      { "jobs": 3 }
      """
    Then the request is refused with status 403

  Scenario: An org admin changes some periods, and the change is audited
    When "Ada Admin" sets the data retention to:
      """
      { "exports": 30, "auditLog": 365 }
      """
    Then the request succeeds
    And the data retention settings are:
      | records                    | kept for |
      | Finished jobs              | 7 days   |
      | Webhook deliveries         | 30 days  |
      | Finished scheduled actions | 90 days  |
      | Exports                    | 30 days  |
      | Audit log                  | 365 days |
      | Entry history              | forever  |
      | Notifications              | 90 days  |
    And the organization's audit log records "retention.changed" by "Ada Admin" with:
      """
      { "from": { "exports": null, "auditLog": null }, "to": { "exports": 30, "auditLog": 365 } }
      """

  Scenario: A period is a whole number of days from 1 to 3650, or forever
    When "Ada Admin" sets the data retention to:
      """
      { "jobs": 0 }
      """
    Then the request is refused with status 400
    And the error message contains "Finished jobs: give a whole number of days from 1 to 3650, or keep forever"
    When "Ada Admin" sets the data retention to:
      """
      { "jobs": null }
      """
    Then the request succeeds

  Scenario: Finished jobs are deleted once their period is over
    Given "Olive Owner" has exported the entry "Kickoff" as PDF
    When 6 days go by
    And the daily clean-up runs
    Then the last clean-up removed:
      | records       | count |
      | Finished jobs | 0     |
    When 2 days go by
    And the daily clean-up runs
    Then the last clean-up removed:
      | records       | count |
      | Finished jobs | 1     |

  Scenario: Exports are kept forever unless a period is set, then expire and are made again
    Given "Olive Owner" has exported the entry "Kickoff" as PDF
    When 400 days go by
    And the daily clean-up runs
    And "Olive Owner" opens the export history of "Kickoff"
    Then the response contains:
      """
      [{ "format": "pdf", "status": "done" }]
      """
    When "Ada Admin" sets the data retention to:
      """
      { "exports": 30 }
      """
    And the daily clean-up runs
    And "Olive Owner" opens the export history of "Kickoff"
    Then the response contains:
      """
      [{ "format": "pdf", "status": "expired" }]
      """
    When "Olive Owner" sends GET "/api/projects/{project}/exports/{var:export}/download"
    Then the request is refused with status 404
    When "Olive Owner" exports the entry "Kickoff" as PDF
    And the job worker runs
    Then the export is done

  Scenario: The audit log is kept forever unless a period is set
    When "Olive Owner" changes the project settings to:
      """
      { "name": "Launch 2026" }
      """
    And 400 days go by
    And the daily clean-up runs
    Then the project's audit log lists, newest first:
      | action          | by          | details                   |
      | project.updated | Olive Owner | { "name": "Launch 2026" } |
      | entry.created        | Olive Owner |                      |
      | content_type.created | Olive Owner |                      |
    When "Ada Admin" sets the data retention to:
      """
      { "auditLog": 365 }
      """
    And the daily clean-up runs
    Then the project's audit log lists, newest first:
      | action | by | details |

  Scenario: Old history is cleaned up, but each entry keeps its latest 20 versions
    Given "Olive Owner" has saved the entry "Kickoff" 24 times, a day apart
    And "Ada Admin" sets the data retention to:
      """
      { "entryHistory": 180 }
      """
    When 100 days go by
    And the daily clean-up runs
    Then the history of the entry "Kickoff" holds versions 1 to 25
    When 100 days go by
    And the daily clean-up runs
    Then the history of the entry "Kickoff" holds versions 6 to 25

  Scenario: The clean-up runs every day by itself
    Given the daily clean-up is scheduled
    And "Olive Owner" has exported the entry "Kickoff" as PDF
    When 8 days go by
    And the job worker runs
    Then the last clean-up removed:
      | records       | count |
      | Finished jobs | 1     |
    And the next clean-up is due in 1 day
