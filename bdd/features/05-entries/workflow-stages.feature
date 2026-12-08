Feature: Workflow stages
  Every project's workflow starts with Draft and In review and ends with Approved. A project's
  owners can add review stages of their own between In review and Approved ("Legal review",
  "Brand review"), in the order entries go through them. Each stage says which roles may move
  entries into it and which may move them out of it, on to the next stage or back to draft;
  owners always may. Moving into a stage tells the people who may move it on, bulk workflow
  moves follow the stages, and a stage can't be removed while entries are in it.

  Background:
    Given a project "Launch" with members:
      | name             | role        |
      | Olive Owner      | owner       |
      | Cora Contributor | contributor |
      | Eddie Editor     | editor      |
      | Paula Publisher  | publisher   |
      | Ada Admin        | admin       |
    And the project has a content type "Brief" with fields:
      | uid   | name  | type | required |
      | title | Title | text | yes      |

  Scenario: Without stages of its own, a project has the three built-in ones
    When "Eddie Editor" lists the workflow stages
    Then the request succeeds
    And the workflow goes "Draft, In review, Approved"
    And the response contains:
      """
      { "stages": [], "canManage": false }
      """

  Scenario: An owner adds review stages, which every member sees in order
    When "Olive Owner" sets the workflow stages to:
      | name         | moved in by | moved out by |
      | Legal review | editor      | admin        |
      | Brand review | admin       | publisher    |
    Then the request succeeds
    When "Cora Contributor" lists the workflow stages
    Then the workflow goes "Draft, In review, Legal review, Brand review, Approved"
    And the response contains:
      """
      { "stages": [
        { "name": "Legal review", "enter": ["editor"], "leave": ["admin"], "enterNames": ["Editor"], "leaveNames": ["Admin"], "entries": 0 },
        { "name": "Brand review", "enter": ["admin"], "leave": ["publisher"], "entries": 0 }
      ] }
      """

  Scenario: Entries go through every stage on their way to approved
    Given the project's workflow has the stages:
      | name         | moved in by | moved out by |
      | Legal review | editor      | admin        |
      | Brand review | admin       | publisher    |
    And "Cora Contributor" has created a "Brief" entry titled "Kickoff"
    And "Cora Contributor" has moved the entry "Kickoff" to "in review"
    When "Eddie Editor" opens the entry "Kickoff"
    Then the response contains:
      """
      { "workflowStage": "in_review", "stageName": "In review", "actions": { "transitions": [
        { "label": "Send to Legal review", "requiresValid": true },
        { "to": "draft", "label": "Return to draft", "requiresValid": false }
      ] } }
      """
    When "Eddie Editor" moves the entry "Kickoff" to "Legal review"
    Then the request succeeds
    And the entry "Kickoff" has the stage "Legal review"
    And the response contains:
      """
      { "stageName": "Legal review", "actions": { "transitions": [] } }
      """
    When "Ada Admin" moves the entry "Kickoff" to "Brand review"
    Then the request succeeds
    When "Paula Publisher" moves the entry "Kickoff" to "approved"
    Then the request succeeds
    And the entry "Kickoff" has the stage "approved"
    And the audit log records these stage changes of the entry "Kickoff":
      | from         | to           | by               |
      | Draft        | In review    | Cora Contributor |
      | In review    | Legal review | Eddie Editor     |
      | Legal review | Brand review | Ada Admin        |
      | Brand review | Approved     | Paula Publisher  |

  Scenario: Skipping a stage isn't a move
    Given the project's workflow has the stages:
      | name         | moved in by | moved out by |
      | Legal review | editor      | admin        |
    And "Cora Contributor" has created a "Brief" entry titled "Kickoff"
    And "Cora Contributor" has moved the entry "Kickoff" to "in review"
    When "Olive Owner" moves the entry "Kickoff" to "approved"
    Then the request is refused with status 400 and code "invalid_move"
    And the entry "Kickoff" has the stage "in review"

  Scenario Outline: Each stage says who may move entries into it and out of it
    Given the project's workflow has the stages:
      | name         | moved in by | moved out by |
      | Legal review | editor      | admin        |
      | Brand review | admin       | publisher    |
    And "Cora Contributor" has created a "Brief" entry titled "Kickoff"
    And the entry "Kickoff" has reached the "<from>" stage
    When "<person>" moves the entry "Kickoff" to "<to>"
    Then the move is <outcome>

    Examples: Into the first stage: its "moved in by" roles, and owners
      | from      | to           | person          | outcome |
      | in review | Legal review | Eddie Editor    | allowed |
      | in review | Legal review | Paula Publisher | refused |
      | in review | Legal review | Olive Owner     | allowed |

    Examples: On to the next stage: moved out of this one and into that one
      | from         | to           | person       | outcome |
      | Legal review | Brand review | Ada Admin    | allowed |
      | Legal review | Brand review | Eddie Editor | refused |

    Examples: From the last stage to approved: its "moved out by" roles
      | from         | to       | person          | outcome |
      | Brand review | approved | Paula Publisher | allowed |
      | Brand review | approved | Ada Admin       | refused |

    Examples: Back to draft: its "moved out by" roles
      | from         | to    | person           | outcome |
      | Legal review | draft | Ada Admin        | allowed |
      | Legal review | draft | Cora Contributor | refused |
      | Legal review | draft | Eddie Editor     | refused |

  Scenario: Moving on from a stage needs the required fields filled in
    Given the project's workflow has the stages:
      | name         | moved in by | moved out by |
      | Legal review | editor      | admin        |
    And "Cora Contributor" has created a "Brief" entry titled "Kickoff"
    And the entry "Kickoff" has reached the "Legal review" stage
    And the "Brief" content type now requires a text field "Owner"
    When "Ada Admin" moves the entry "Kickoff" to "approved"
    Then the error message contains "Fill in the required fields"
    And the entry "Kickoff" has the stage "Legal review"

  Scenario: A custom role can be given a stage
    Given the project has a custom role "Lawyer" copied from the "contributor" role
    And a user "Lou Lawyer"
    And "Lou Lawyer" is a member of the project with the custom role "Lawyer"
    And the project's workflow has the stages:
      | name         | moved in by | moved out by |
      | Legal review | editor      | Lawyer       |
    And "Cora Contributor" has created a "Brief" entry titled "Kickoff"
    And the entry "Kickoff" has reached the "Legal review" stage
    When "Lou Lawyer" moves the entry "Kickoff" to "approved"
    Then the move is allowed

  Scenario: Moving into a stage tells everyone who may move it on
    Given the project's workflow has the stages:
      | name         | moved in by | moved out by |
      | Legal review | editor      | admin        |
    And "Cora Contributor" has created a "Brief" entry titled "Kickoff"
    And "Cora Contributor" has moved the entry "Kickoff" to "in review"
    When "Eddie Editor" moves the entry "Kickoff" to "Legal review"
    Then the notifications of "Ada Admin" are:
      | notification                                | read |
      | Eddie Editor sent “Kickoff” to Legal review | no   |
    And the first notification of "Olive Owner" says "Eddie Editor sent “Kickoff” to Legal review"
    And "Paula Publisher" has no notifications
    When "Ada Admin" moves the entry "Kickoff" to "approved"
    Then the first notification of "Cora Contributor" says "Ada Admin approved “Kickoff”"

  Scenario: Submitting for review tells those who may send it on to the first stage
    Given the project's workflow has the stages:
      | name         | moved in by | moved out by |
      | Legal review | admin       | admin        |
    And "Cora Contributor" has created a "Brief" entry titled "Kickoff"
    When "Cora Contributor" moves the entry "Kickoff" to "in review"
    Then the first notification of "Ada Admin" says "Cora Contributor submitted “Kickoff” for review"
    And "Eddie Editor" has no notifications

  Scenario: Moving many entries to a stage at once
    Given the project's workflow has the stages:
      | name         | moved in by | moved out by |
      | Legal review | editor      | admin        |
    And "Cora Contributor" has created a "Brief" entry titled "Alpha"
    And "Cora Contributor" has created a "Brief" entry titled "Beta"
    And "Cora Contributor" has created a "Brief" entry titled "Gamma"
    And "Cora Contributor" has moved the entry "Alpha" to "in review"
    And "Cora Contributor" has moved the entry "Beta" to "in review"
    When "Eddie Editor" selects the entries "Alpha, Beta, Gamma" and moves them to "Legal review"
    Then the bulk results say "2 moved to Legal review, 1 skipped"
    And the entry "Beta" has the stage "Legal review"
    And the entry "Gamma" has the stage "draft"
    And the notifications of "Ada Admin" are:
      | notification                                | read |
      | Eddie Editor sent 2 entries to Legal review | no   |

  Scenario: Finding the entries waiting in a stage
    Given the project's workflow has the stages:
      | name         | moved in by | moved out by |
      | Legal review | editor      | admin        |
    And "Cora Contributor" has created a "Brief" entry titled "Alpha"
    And "Cora Contributor" has created a "Brief" entry titled "Beta"
    And the entry "Alpha" has reached the "Legal review" stage
    When "Eddie Editor" lists the entries with the filters:
      | stage | Legal review |
    Then the response contains:
      """
      { "total": 1, "items": [{ "title": "Alpha", "stageName": "Legal review" }] }
      """

  Scenario: Renaming and reordering stages keeps the entries in them
    Given the project's workflow has the stages:
      | name         | moved in by | moved out by |
      | Legal review | editor      | admin        |
      | Brand review | admin       | publisher    |
    And "Cora Contributor" has created a "Brief" entry titled "Kickoff"
    And the entry "Kickoff" has reached the "Legal review" stage
    When "Olive Owner" changes the workflow stages to:
      | stage        | name           | moved in by | moved out by |
      | Brand review | Brand review   | admin       | publisher    |
      | Legal review | Legal sign-off | editor      | admin        |
    Then the request succeeds
    And the workflow goes "Draft, In review, Brand review, Legal sign-off, Approved"
    And the entry "Kickoff" has the stage "Legal sign-off"

  Scenario: A stage with entries in it can't be removed
    Given the project's workflow has the stages:
      | name         | moved in by | moved out by |
      | Legal review | editor      | admin        |
      | Brand review | admin       | publisher    |
    And "Cora Contributor" has created a "Brief" entry titled "Kickoff"
    And the entry "Kickoff" has reached the "Legal review" stage
    When "Olive Owner" sets the workflow stages to:
      | name         | moved in by | moved out by |
      | Brand review | admin       | publisher    |
    Then the request is refused with status 409 and code "stage_in_use"
    And the error message contains "1 entry is in Legal review"
    When "Ada Admin" moves the entry "Kickoff" to "draft"
    And "Olive Owner" sets the workflow stages to:
      | name         | moved in by | moved out by |
      | Brand review | admin       | publisher    |
    Then the request succeeds
    And the workflow goes "Draft, In review, Brand review, Approved"

  Scenario Outline: Stages need names of their own
    When "Olive Owner" sets the workflow stages to:
      | name   | moved in by | moved out by |
      | <name> | editor      | admin        |
      | <also> | editor      | admin        |
    Then the request is refused with status 400
    And the error message contains "<message>"

    Examples:
      | name         | also         | message                        |
      | Legal review | legal review | There's already a stage called |
      | Approved     | Legal review | There's already a stage called |
      |              | Legal review | Every stage needs a name       |

  Scenario: Only owners change the stages, and two owners changing them at once don't overwrite each other
    When "Ada Admin" sets the workflow stages to:
      | name         | moved in by | moved out by |
      | Legal review | editor      | admin        |
    Then the request is refused with status 403
    When "Olive Owner" sets the workflow stages from version 0 to:
      | name         | moved in by | moved out by |
      | Legal review | editor      | admin        |
    Then the request succeeds
    When "Olive Owner" sets the workflow stages from version 0 to:
      | name         | moved in by | moved out by |
      | Brand review | editor      | admin        |
    Then the request is refused with status 409 and code "stale_workflow"

  Scenario: Changing the stages is in the audit log
    When "Olive Owner" sets the workflow stages to:
      | name         | moved in by | moved out by |
      | Legal review | editor      | admin        |
    Then the audit log has "Olive Owner" changing the workflow stages to "Legal review"
