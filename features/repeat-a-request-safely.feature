Feature: Repeat a request safely
  As an application that lost the response of a request
  I want to send it again with the same idempotency key
  So that I get the answer it would have had

  Scenario: A request that failed before its response was kept runs again
    Given a request with a key applied its effect and failed
    When the same request arrives with the same key
    Then it runs again, and a handler that is safe to repeat changes nothing

  Scenario: A request that outlives its lease runs again
    Given a request runs longer than the lease of its key
    When the same key arrives again
    Then the repetition runs, and its response is the one that is kept

  Scenario: A finished request is answered again without running
    Given a request with a key finished
    When the same request arrives with the same key
    Then it gets the same status, location and body, and nothing runs

  Scenario: A request without a key runs every time
    When the same request arrives twice without a key
    Then it runs twice

  Scenario: The key of a caller does not affect another caller
    When two callers send the same key
    Then both requests run

  Scenario: A request without a signed in caller is not protected
    When a request with a key and no caller arrives twice
    Then it runs twice

  Scenario: A repetition while the first request runs is refused
    Given a request with a key is running
    When the same key arrives again
    Then it is answered 409 with the code IDEMPOTENCY_KEY_IN_PROGRESS

  Scenario: A key used for another request is refused
    Given a request with a key finished
    When the same key arrives with another body or other parameters
    Then it is answered 422 with the code IDEMPOTENCY_KEY_REUSED

  Scenario: A rejection is answered again
    Given a request with a key was rejected by a rule
    When the same request arrives with the same key
    Then it gets the same rejection, and nothing runs

  Scenario: A temporary failure runs again
    Given a request with a key was answered 409, 412, 429 or 5xx
    When the same request arrives with the same key
    Then it runs again

  Scenario: An application that did not register it refuses the key
    Given the application did not register where keys are kept
    When a request with a key arrives
    Then it fails instead of running unprotected
