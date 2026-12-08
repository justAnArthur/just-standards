-- An account is named after its GitHub login. 0012 kept the old business's name, which a user may have renamed
-- after a repo (the justanarthur account showed as "just-agents").
UPDATE github_account SET name = gi.account_login
FROM github_installation gi
WHERE gi.id = github_account.installation_id AND github_account.name <> gi.account_login;
