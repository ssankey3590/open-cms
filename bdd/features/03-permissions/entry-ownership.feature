Feature: Entry ownership
  Some rights depend on who created an entry. Contributors and Authors edit, delete and submit
  their own entries; Editors and above may do so with anyone's. Authors publish their own
  entries; Publishers publish anyone's. Each entry the API returns says what the caller may
  do with it, by the same rules the server enforces, so the editor shows only the buttons that
  will work.

  Background:
    Given a project "Handbook" with members:
      | name              | role        |
      | Olive Owner       | owner       |
      | Pat Publisher     | publisher   |
      | Eddie Editor      | editor      |
      | Arthur Author     | author      |
      | Cora Contributor  | contributor |
      | Cliff Contributor | contributor |
      | Sam Subscriber    | subscriber  |
    And the project has a content type "Article" with fields:
      | uid   | name  | type | required |
      | title | Title | text | yes      |
    And "Cora Contributor" has created an "Article" entry titled "Cora's draft"

  Scenario Outline: Editing and deleting someone's entry: <person> tries to <action>
    When "<person>" attempts to <action>
    Then the request <outcome>

    Examples: Editing
      | person            | action                        | outcome                    |
      | Cora Contributor  | edit the entry "Cora's draft" | succeeds                   |
      | Cliff Contributor | edit the entry "Cora's draft" | is refused with status 403 |
      | Arthur Author     | edit the entry "Cora's draft" | is refused with status 403 |
      | Eddie Editor      | edit the entry "Cora's draft" | succeeds                   |

    Examples: Deleting
      | person            | action                          | outcome                    |
      | Cora Contributor  | delete the entry "Cora's draft" | succeeds                   |
      | Cliff Contributor | delete the entry "Cora's draft" | is refused with status 403 |
      | Arthur Author     | delete the entry "Cora's draft" | is refused with status 403 |
      | Eddie Editor      | delete the entry "Cora's draft" | succeeds                   |

    Examples: Submitting for review
      | person            | action                                     | outcome                    |
      | Cora Contributor  | submit the entry "Cora's draft" for review | succeeds                   |
      | Cliff Contributor | submit the entry "Cora's draft" for review | is refused with status 403 |
      | Eddie Editor      | submit the entry "Cora's draft" for review | succeeds                   |

  Scenario: The refusal says why
    When "Cliff Contributor" attempts to edit the entry "Cora's draft"
    Then the error message contains "can’t edit this entry"

  Scenario Outline: An entry in review: <person> tries to <action>
    Given the entry "Cora's draft" is waiting for review
    When "<person>" attempts to <action>
    Then the request <outcome>

    Examples:
      | person            | action                                   | outcome                    |
      | Cora Contributor  | return the entry "Cora's draft" to draft | succeeds                   |
      | Cliff Contributor | return the entry "Cora's draft" to draft | is refused with status 403 |
      | Eddie Editor      | return the entry "Cora's draft" to draft | succeeds                   |
      | Cora Contributor  | approve the entry "Cora's draft"         | is refused with status 403 |
      | Eddie Editor      | approve the entry "Cora's draft"         | succeeds                   |

  Scenario Outline: Only reviewers reopen an approved entry (<person>)
    Given the entry "Cora's draft" has been approved
    When "<person>" attempts to reopen the entry "Cora's draft"
    Then the request <outcome>

    Examples:
      | person           | outcome                    |
      | Cora Contributor | is refused with status 403 |
      | Eddie Editor     | succeeds                   |

  Scenario Outline: Publishing: <person> tries to <action>
    Given "Arthur Author" has created an "Article" entry titled "Arthur's news"
    When "<person>" attempts to <action>
    Then the request <outcome>

    Examples:
      | person        | action                            | outcome                    |
      | Arthur Author | publish the entry "Arthur's news" | succeeds                   |
      | Arthur Author | publish the entry "Cora's draft"  | is refused with status 403 |
      | Pat Publisher | publish the entry "Cora's draft"  | succeeds                   |
      | Pat Publisher | publish the entry "Arthur's news" | succeeds                   |

  Scenario Outline: Unpublishing: <person> tries to unpublish <whose> entry
    Given "Arthur Author" has created an "Article" entry titled "Arthur's news"
    And the entry "<entry>" has been published to "production"
    When "<person>" attempts to unpublish the entry "<entry>"
    Then the request <outcome>

    Examples:
      | person        | whose          | entry         | outcome                    |
      | Arthur Author | their own      | Arthur's news | succeeds                   |
      | Arthur Author | someone else's | Cora's draft  | is refused with status 403 |
      | Pat Publisher | someone else's | Arthur's news | succeeds                   |

  Scenario Outline: What <person> may do with Cora's draft
    When "<person>" views what they may do with the entry "Cora's draft"
    Then the request succeeds
    And the response contains:
      """
      { "actions": { "canEdit": <edit>, "canDelete": <delete>, "canPublish": <publish>, "canUnpublish": <publish>, "canExport": <export>, "transitions": <transitions> } }
      """

    Examples:
      | person            | edit  | delete | publish | export | transitions                                           |
      | Cora Contributor  | true  | true   | false   | true   | [{ "to": "in_review", "label": "Submit for review" }] |
      | Cliff Contributor | false | false  | false   | true   | []                                                    |
      | Arthur Author     | false | false  | false   | true   | []                                                    |
      | Eddie Editor      | true  | true   | false   | true   | [{ "to": "in_review", "label": "Submit for review" }] |
      | Pat Publisher     | true  | true   | true    | true   | [{ "to": "in_review", "label": "Submit for review" }] |
      | Sam Subscriber    | false | false  | false   | false  | []                                                    |

  Scenario Outline: What <person> may do with Cora's draft while it's in review
    Given the entry "Cora's draft" is waiting for review
    When "<person>" views what they may do with the entry "Cora's draft"
    Then the response contains:
      """
      { "actions": { "transitions": <transitions> } }
      """

    Examples:
      | person            | transitions                                                                               |
      | Cora Contributor  | [{ "to": "draft", "label": "Return to draft" }]                                           |
      | Cliff Contributor | []                                                                                        |
      | Eddie Editor      | [{ "to": "approved", "label": "Approve" }, { "to": "draft", "label": "Return to draft" }] |
