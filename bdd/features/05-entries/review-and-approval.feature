Feature: Review and approval
  Every entry has a stage: Draft, In review or Approved. Its author submits it for review once
  every required field is filled in, and a reviewer (editors and above, by default) approves it
  or returns it to draft. An entry in review can still be edited and stays in review, but a
  reviewer can only approve the version they saw. Editing an approved entry returns it to
  draft, because the approval was for the earlier content. Moves can carry a comment, kept in
  the entry's history and the project's audit log.

  Background:
    Given a project "Launch" with members:
      | name             | role        |
      | Olive Owner      | owner       |
      | Cora Contributor | contributor |
      | Carl Contributor | contributor |
      | Eddie Editor     | editor      |
    And the project has a content type "Brief" with fields:
      | uid    | name   | type   | required |
      | title  | Title  | text   | yes      |
      | due    | Due    | date   | yes      |
      | budget | Budget | number |          |

  Scenario: Submitting for review needs every required field filled in
    Given "Cora Contributor" has created a "Brief" entry titled "Kickoff"
    When "Cora Contributor" moves the entry "Kickoff" to "in review"
    Then the entry is refused with these field errors:
      | field | error    |
      | due   | Required |
    And the error message contains "Fill in the required fields"
    And the entry "Kickoff" has the stage "draft"

  Scenario: From draft, through review, to approved
    Given "Cora Contributor" has created a "Brief" entry with:
      """
      { "title": "Kickoff", "due": "2026-11-02" }
      """
    When "Cora Contributor" moves the entry "Kickoff" to "in review"
    Then the request succeeds
    And the response contains:
      """
      { "workflowStage": "in_review", "version": 2, "actions": { "transitions": [{ "to": "draft", "label": "Return to draft" }] } }
      """
    When "Eddie Editor" moves the entry "Kickoff" to "approved"
    Then the request succeeds
    And the entry "Kickoff" has the stage "approved"
    And the response contains:
      """
      { "actions": { "transitions": [{ "to": "draft", "label": "Reopen" }] } }
      """

  Scenario Outline: Who may make each move
    Given "Cora Contributor" has created a "Brief" entry with:
      """
      { "title": "Kickoff", "due": "2026-11-02" }
      """
    And the entry "Kickoff" has reached the "<from>" stage
    When "<person>" moves the entry "Kickoff" to "<to>"
    Then the move is <outcome>

    Examples: Submit for review: whoever may edit the entry
      | from  | to        | person           | outcome |
      | draft | in review | Cora Contributor | allowed |
      | draft | in review | Carl Contributor | refused |
      | draft | in review | Eddie Editor     | allowed |

    Examples: Approve: reviewers only, so a contributor can't approve even their own entry
      | from      | to       | person           | outcome |
      | in review | approved | Cora Contributor | refused |
      | in review | approved | Eddie Editor     | allowed |

    Examples: Return to draft: a reviewer sending it back, or its author withdrawing it
      | from      | to    | person           | outcome |
      | in review | draft | Cora Contributor | allowed |
      | in review | draft | Carl Contributor | refused |
      | in review | draft | Eddie Editor     | allowed |

    Examples: Reopen: reviewers only
      | from     | to    | person           | outcome |
      | approved | draft | Cora Contributor | refused |
      | approved | draft | Eddie Editor     | allowed |

  Scenario: An entry can't skip review
    Given "Eddie Editor" has created a "Brief" entry with:
      """
      { "title": "Kickoff", "due": "2026-11-02" }
      """
    When "Eddie Editor" moves the entry "Kickoff" to "approved"
    Then the request is refused with status 400
    And the error message contains "can't move from Draft to Approved"

  Scenario: Approving checks the entry against its content type again
    Given "Cora Contributor" has created a "Brief" entry with:
      """
      { "title": "Kickoff", "due": "2026-11-02" }
      """
    And the entry "Kickoff" has reached the "in review" stage
    And the "Brief" content type now requires a text field "Sponsor"
    When "Eddie Editor" moves the entry "Kickoff" to "approved"
    Then the entry is refused with these field errors:
      | field   | error    |
      | sponsor | Required |
    And the entry "Kickoff" has the stage "in review"

  Scenario: Editing an approved entry returns it to draft
    Given "Cora Contributor" has created a "Brief" entry with:
      """
      { "title": "Kickoff", "due": "2026-11-02" }
      """
    And the entry "Kickoff" has been approved
    When "Cora Contributor" saves the entry "Kickoff" with:
      """
      { "title": "Kickoff", "due": "2026-11-09" }
      """
    Then the request succeeds
    And the response's "workflowStage" is "draft"
    And the audit log records these stage changes of the entry "Kickoff":
      | from      | to        | by               | by editing |
      | Draft     | In review | Olive Owner      | no         |
      | In review | Approved  | Olive Owner      | no         |
      | Approved  | Draft     | Cora Contributor | yes        |

  Scenario: An entry in review can still be edited, and reviewers approve what they saw
    Given "Cora Contributor" has created a "Brief" entry with:
      """
      { "title": "Kickoff", "due": "2026-11-02" }
      """
    And the entry "Kickoff" has reached the "in review" stage
    And "Eddie Editor" opens the entry "Kickoff"
    And the response's "version" is remembered as "seen by the reviewer"
    When "Cora Contributor" saves the entry "Kickoff" with:
      """
      { "title": "Kickoff", "due": "2026-11-02", "budget": 5000 }
      """
    Then the request succeeds
    And the response's "workflowStage" is "in_review"
    When "Eddie Editor" sends POST "/api/projects/{project}/entries/{entry:Kickoff}/workflow" with:
      """
      { "to": "approved", "version": {var:seen by the reviewer} }
      """
    Then the request is refused with status 409 and code "stale_version"
    And the entry "Kickoff" has the stage "in review"
    When "Eddie Editor" moves the entry "Kickoff" to "approved"
    Then the request succeeds

  Scenario: Comments are kept with the move
    Given "Cora Contributor" has created a "Brief" entry with:
      """
      { "title": "Kickoff", "due": "2026-11-02" }
      """
    And the entry "Kickoff" has reached the "in review" stage
    When "Eddie Editor" moves the entry "Kickoff" to "draft" with the comment "Needs a budget"
    Then the request succeeds
    And the history of the entry "Kickoff" is:
      | version | change        | stage     | by               | comment        |
      | 3       | stage changed | Draft     | Eddie Editor     | Needs a budget |
      | 2       | stage changed | In review | Olive Owner      |                |
      | 1       | created       | Draft     | Cora Contributor |                |
    And the audit log records these stage changes of the entry "Kickoff":
      | from      | to        | by           | comment        |
      | Draft     | In review | Olive Owner  |                |
      | In review | Draft     | Eddie Editor | Needs a budget |

  Scenario: A move made on an outdated version is refused
    Given "Cora Contributor" has created a "Brief" entry with:
      """
      { "title": "Kickoff", "due": "2026-11-02" }
      """
    And "Cora Contributor" saves the entry "Kickoff" with:
      """
      { "title": "Kickoff", "due": "2026-11-02", "budget": 10 }
      """
    When "Cora Contributor" moves version 1 of the entry "Kickoff" to "in review"
    Then the request is refused with status 409 and code "stale_version"
    And the entry "Kickoff" has the stage "draft"
