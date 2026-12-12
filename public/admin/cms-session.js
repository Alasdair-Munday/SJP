(() => {
  window.sjpCmsAuthorization = () => {
    let token;
    try {
      token = JSON.parse(localStorage.getItem("decap-cms-user"))?.token ??
        JSON.parse(localStorage.getItem("netlify-cms-user"))?.token;
    } catch {
      throw new Error("Sign out of the Content Manager and sign in again.");
    }
    if (!token) throw new Error("Sign in to the Content Manager to manage media.");
    return "Bearer " + token;
  };
})();
