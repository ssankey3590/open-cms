Feature: Saving automatically
  There's no Save button: the entry editor saves a moment after you stop typing, one save at a
  time, and the status next to the entry's title says where things stand. A value that fails
  the form's own checks isn't sent until it's fixed, and once someone else has changed the
  entry meanwhile, saving stops instead of overwriting their work.

  Specified against the editor's saver (client/src/utils/autosaver.ts) with short, real pauses.

  Background:
    Given an autosaver holding "a" that saves 300 ms after the last change

  Scenario: Saving waits until you stop typing
    When the value changes to "ab"
    Then the save status reads "Unsaved changes"
    When 100 milliseconds go by
    And the value changes to "abc"
    And 100 milliseconds go by
    Then nothing has been saved
    And "abc" is being saved
    And the save status reads "Saving…"
    When the save succeeds
    Then the saves sent are "abc"
    And the save status reads "All changes saved"

  Scenario: Typing back what was saved needs no save
    When the value changes to "b"
    And the value changes to "a"
    And 400 milliseconds go by
    Then nothing has been saved
    And the save status reads "All changes saved"

  Scenario: One save at a time, and changes made meanwhile follow it
    When the value changes to "b"
    Then "b" is being saved
    When the value changes to "c"
    And 400 milliseconds go by
    Then the saves sent are "b"
    When the save succeeds
    Then "c" is being saved
    When the save succeeds
    Then the saves sent are "b, c"
    And the save status reads "All changes saved"

  Scenario: A value that fails the form's checks isn't sent until it's fixed
    Given values containing "!" fail the form's checks
    When the value changes to "b!"
    And 400 milliseconds go by
    Then nothing has been saved
    And the save status reads "Not saved: fix the highlighted fields"
    When the value changes to "b"
    Then "b" is being saved

  Scenario: Saving stops when someone else changed the entry first
    When the value changes to "b"
    And "b" is being saved
    And the save fails because someone else saved the entry first
    Then the save status reads "Not saved"
    When the value changes to "c"
    And 400 milliseconds go by
    Then the saves sent are "b"
    And the save status reads "Not saved"

  Scenario: Loading their version starts saving again
    When the value changes to "b"
    And "b" is being saved
    And the save fails because someone else saved the entry first
    And their version "z" is loaded
    Then the save status reads "All changes saved"
    When the value changes to "zz"
    Then "zz" is being saved

  Scenario: After a failed connection, the next change tries again
    When the value changes to "b"
    And "b" is being saved
    And the save fails because the connection dropped
    Then the save status reads "Couldn’t save"
    When the value changes to "bc"
    Then "bc" is being saved
    When the save succeeds
    Then the saves sent are "b, bc"

  Scenario: Saving everything now, without waiting for the pause
    When the value changes to "b"
    And the editor asks for everything to be saved now
    Then "b" is being saved
    When the save succeeds
    Then saving everything now succeeds

  Scenario: Saving everything now fails while a value is invalid
    Given values containing "!" fail the form's checks
    When the value changes to "b!"
    And the editor asks for everything to be saved now
    Then saving everything now fails
    And nothing has been saved

  # A translation has a saver of its own, shown instead of the entry's while it's open.

  Scenario: Leaving the page with an unsaved translation asks first
    Given a translation holding "t" is open
    Then leaving the page doesn't ask first
    When the translation changes to "tu"
    Then the save status reads "Unsaved changes"
    And leaving the page asks first

  Scenario: Try again saves the translation
    Given a translation holding "t" is open
    When the translation changes to "tu"
    And "tu" is being saved
    And the save fails because the connection dropped
    Then the save status reads "Couldn’t save"
    When the editor tries again
    Then "tu" is being saved
    When the save succeeds
    Then the save status reads "All changes saved"

  Scenario: Someone else saved the entry while the translation was being edited
    Given a translation holding "t" is open
    When the translation changes to "tu"
    And "tu" is being saved
    And the save fails because someone else saved the entry first
    Then the save status reads "Not saved"
    And the editor offers to load their version

  Scenario: Publishing saves the translation first
    Given a translation holding "t" is open
    When the translation changes to "tu"
    And the editor asks for everything to be saved now
    Then "tu" is being saved
    When the save succeeds
    Then saving everything now succeeds

  Scenario: Nothing is published while the translation can't be saved
    Given a translation holding "t" is open
    When the translation changes to "tu"
    And the editor asks for everything to be saved now
    And "tu" is being saved
    And the save fails because someone else saved the entry first
    Then saving everything now fails
