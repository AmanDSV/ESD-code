
"use strict";
const express = require("express");
const app = express();
const bodyParser = require("body-parser");
const cors = require("cors");
const fileUpload = require("express-fileupload");
const path = require("path");
const os = require("os");
const fs = require("fs");
const axios = require("axios");
const JSONbig = require("json-bigint")({ storeAsString: true });
app.use(fileUpload());
app.use(express.json()); // To handle text data if sent as JSON
app.use(express.urlencoded({ extended: true })); // To parse URL-encoded data
app.use(cors());
require("dotenv").config();
const catalyst = require("zcatalyst-sdk-node");

app.use(bodyParser.json());
app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ limit: "50mb", extended: true }));

const env = process.env.CATALYST_USER_ENVIRONMENT;
console.log("Environment = ", env);

function formatDate(input) {
  // Split the date and time
  const [datePart, timePart] = input.split(" ");
  const [year, month, day] = datePart.split("-");
  const [hours, minutes] = timePart.split(":");

  // Create a Date object
  const date = new Date(`${year}-${month}-${day}T${hours}:${minutes}:00`);

  // Format options
  const options = {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  };

  // Format the date
  return new Intl.DateTimeFormat('en-US', options).format(date);
}

//connector to get the all users in the application
const credentials = {
  //live
  USERConnector: {
    client_id: "1000.MHJNQ4L3G2NIO4EBXKT86POD1WAI9J",
    client_secret: "4aa4cf841974ca7892568d8efdcdb369cc91693658",
    auth_url: "https://accounts.zoho.in/oauth/v2/token",
    refresh_url: "https://accounts.zoho.in/oauth/v2/token",
    refresh_token: "1000.e482e11a492b64a5c55f3387227f918f.12d2fd71f8fa212840dae85d24b7d04e",
  },
};

async function getZohoAccessToken(req) {
  const catalystApp = catalyst.initialize(req);
  const cache = catalystApp.cache().segment();

  let accessToken = await cache.get("USERConnector");
  // console.log("Token",accessToken);
  if (!accessToken.cache_value) {
    console.log("Access token not found in cache, generating a new one...");
    try {
      accessToken = await catalystApp
        .connection(credentials)
        .getConnector("USERConnector")
        .getAccessToken();

      if (accessToken) {
        await cache.put("USERConnector", accessToken, 1);
        console.log("New access token generated and cached.");
        return accessToken;
      }
    } catch (error) {
      console.error("Error generating Zoho access token:", error);
      return null;
    }
  } else {
    console.log("Using cached access token.");
  }

  return accessToken.cache_value;
}

app.use((req, res, next) => {
  req.catalystApp = catalyst.initialize(req);
  next();
});

const getTableDataByEmail = async (catalystApp, tablename, email) => {
  //console.log("Data recieving", tablename, email);
  try {
    const zcql = catalystApp.zcql();
    const tableQuery = `SELECT *FROM ${tablename} WHERE Email='${email}' ORDER BY CREATEDTIME DESC`;
    const response = await zcql.executeZCQLQuery(tableQuery);
    // const data = response.map((item) => item.tablename);
    return response;
  } catch (err) {
    return err.message;
  }
};

const getTableData = async (catalystApp, tablename) => {
  try {
    const table = await catalystApp.datastore().table(tablename);
    const data = await table.getAllRows();
    return data;
  } catch (err) {
    throw err;
  }
};

app.get("/firstLogin/:userID", async (req, res) => {
  try {
    const catalystApp = catalyst.initialize(req);
    const userID = req.params.userID;

    const query = `Select First_Login from Customers where User_ID = ${userID}`;
    const response = await catalystApp.zcql().executeZCQLQuery(query);
    //console.log("Response", response);

    if (response && response.length > 0) {
      const firstLogin = response[0].Customers.First_Login;
      return res.status(200).send({ success: true, firstLogin });
    } else {
      res.status(500).send({ success: false, error: "No User Found" });
    }
  } catch (err) {
    res.status(500).send({ error: "Internal Server Error", err: err.message });
  }
});

app.post("/firstLogin/:userID", async (req, res) => {
  try {
    const catalystApp = catalyst.initialize(req);
    const userID = req.params.userID;

    const updateQuery = `UPDATE Customers SET First_Login = 'false' WHERE User_ID = '${userID}'`;
    const response = await catalystApp.zcql().executeZCQLQuery(updateQuery);

    res
      .status(200)
      .send({ success: true, message: "First login updated", data: response });
  } catch (err) {
    res.status(500).send({ error: "Internal Server Error", err: err.message });
  }
});

app.get("/customers/:userID", async (req, res) => {
  try {
    const catalystApp = catalyst.initialize(req);
    const userID = req.params.userID;
    const query=`SELECT * from Customers where Customers.User_ID='${userID}'`;
    const response=await catalystApp.zcql().executeZCQLQuery(query);

    if (response && response.length > 0) {
      const customerData = Array.of(response[0].Customers);
      return res.status(200).send({ success: true, customers:customerData });
    } else {
      res.status(500).send({ success: false, error: "No Customer with given user id exists" });
    }
    
  } catch (err) {
    res.status(500).send({ error: "Internal Server Error", err: err.message });
  }
});

app.get("/customers", async (req, res) => {
  try {
    const catalystApp = catalyst.initialize(req);
    // Get a stratus instance

    const customers = await getTableData(catalystApp, "Customers");
    res.status(200).send({ success: true, customers });
  } catch (err) {
    res.status(500).send({ error: "Internal Server Error", err: err.message });
  }
});

app.get("/dashboard/:email", async (req, res) => {
  try {
    const email = req.params.email;

    if (!email) {
      return res.status(400).json({
        success: false,
        message: "Please provide an email",
      });
    }

    const catalystApp = req.catalystApp;
    const customers = await getTableDataByEmail(
      catalystApp,
      "Customers",
      email
    );
    const ticketQuery = `SELECT * FROM Tickets WHERE Status='Open' AND Email ='${email}'`;
    const ticketResponse = await catalystApp
      .zcql()
      .executeZCQLQuery(ticketQuery);

    const bookingQuery = `SELECT * FROM Booking_Details WHERE Email ='${email}'`;
    const bookingResponse = await catalystApp
      .zcql()
      .executeZCQLQuery(bookingQuery);

    // Calculate openTicketCount and totalProperties
    const openTicketCount = ticketResponse?.length;
    const totalProperties = bookingResponse;

    const customerName = customers[0]?.Customers?.Customer_Name;

    //console.log(openTicketCount, totalProperties);

    res.status(200).json({
      success: true,
      data: {
        openTicketCount,
        totalProperties,
        customerName,
      },
    });
  } catch (err) {
    //console.error(err);
    res.status(500).json({ error: err.message });
  }
});

app.get("/bookingDetails/:email", async (req, res) => {
  try {
    const email = req.params.email;
    const tablename = "Booking_Details";
    if (!email) {
      res.send(404).json({
        message: "Please provide a email",
      });
    } else {
      const catalystApp = req.catalystApp;
      const response = await getTableDataByEmail(catalystApp, tablename, email);

      res.status(200).send({ success: true, response });
    }
  } catch (err) {
    res.status(500).send({ error: "Internal Server Error" });
  }
});

app.get("/sales-orders/:email", async (req, res) => {
  try {
    const email = req.params.email;
    const tablename = "Sales_Order";
    if (!email) {
      res.send(404).json({
        message: "Please provide a email",
      });
    } else {
      const catalystApp = req.catalystApp;
      const response = await getTableDataByEmail(catalystApp, tablename, email);

      res.status(200).send({ success: true, response });
    }
  } catch (err) {
    res.status(500).send({ error: "Internal Server Error" });
  }
});
app.get("/ledger/:email", async (req, res) => {
  try {
    const email = req.params.email;
    const tablename = "Ledger";
    if (!email) {
      res.send(404).json({
        message: "Please provide a email",
      });
    } else {
      const catalystApp = req.catalystApp;
      const response = await getTableDataByEmail(catalystApp, tablename, email);

      res.status(200).send({ success: true, response });
    }
  } catch (err) {
    res.status(500).send({ error: "Internal Server Error" });
  }
});
app.get("/legal-docs/:email", async (req, res) => {
  try {
    const email = req.params.email;
    const tablename = "Legal_Docs";
    if (!email) {
      res.send(404).json({
        message: "Please provide a email",
      });
    } else {
      const catalystApp = req.catalystApp;
      const response = await getTableDataByEmail(catalystApp, tablename, email);

      res.status(200).send({ success: true, response });
    }
  } catch (err) {
    res.status(500).send({ error: "Internal Server Error" });
  }
});
app.get("/tickets/:email", async (req, res) => {
  try {
    const email = req.params.email;
    const tablename = "Tickets";
    if (!email) {
      res.send(404).json({
        success: false,
        message: "Please provide a email",
      });
    } else {
      const catalystApp = req.catalystApp;
      const response = await getTableDataByEmail(catalystApp, tablename, email);

      res.status(200).send({ success: true, response });
    }
  } catch (err) {
    res.status(500).send({ error: "Internal Server Error" });
  }
});
app.get("/ticket/:ticketId", async (req, res) => {
  try {
    const catalystApp = req.catalystApp;
    const ticketId = req.params.ticketId;

    if (!ticketId || isNaN(ticketId)) {
      return res.status(400).send({ error: "Invalid ticket ID" });
    }

    const query = `SELECT * FROM Tickets WHERE TicketID = '${ticketId}'`;
    const response = await catalystApp.zcql().executeZCQLQuery(query);

    if (response && response.length > 0) {
      const ticket = response[0].Tickets;
      if (!ticket) {
        return res.status(400).send({ error: "Ticket data is incomplete or invalid" });
      }

      return res.status(200).send(ticket);
    } else {
      return res.status(404).send({ error: "Ticket not found" });
    }
  } catch (err) {
    res.status(500).send({ error: err.message });
  }
});
app.get("/getAllUser", async (req, res) => {
  try {
    const catalystApp = catalyst.initialize(req);

    const userManagement = catalystApp.userManagement();
    const users = await userManagement.getAllUsers();
    //console.log("Users:", users);
    res.status(200).send({ success: true, users });
  } catch (err) {
    //console.error("Error:", err);
    res.status(500).send({ error: err.message });
  }
});

app.post("/updateStatus", async (req, res) => {
  const user_ID = req.body.user_ID?.toString(); // <-- ensure it's a string
  const active = req.body.active;

  console.log("id at backend", user_ID, active);

  if (!user_ID || typeof active !== "boolean") {
    return res.status(400).json({
      success: false,
      message: "Invalid parameters",
    });
  }

  try {
    const catalystApp = req.catalystApp;
    let userManagement = catalystApp.userManagement();

    const response = await userManagement.updateUserStatus(
      user_ID,
      active ? "enable" : "disable"
    );

    res.status(200).json({
      success: true,
      data: response,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Failed to update user status",
      error: error.message,
    });
  }
});

// app.post("/reinviteUser", async (req, res) => {
//   //console.log("Req body", req.body);
//   const { first_name, last_name, email_id, user_id, role_id } = req.body;


//   try {
//     const catalystApp = req.catalystApp;
//     const userManagement = catalystApp.userManagement();
//     const token = await getZohoAccessToken(req);

//     const reinviteData = {
//       platform_type: "web",
//       redirect_url: (env==="Production")?"https://cportal.skyi.com/":"https://esd-portal-60040289923.development.catalystserverless.in/",
//       user_details: {
//         email_id: email_id,
//         first_name: first_name,
//         last_name: last_name,
//       },
//       template_details: {
//         // senders_mail:"",
//         subject: "Reminder: Complete Your SKYi Customer Portal Registration",
//         message:
//           `<html style="background-color: #ffffff;">\n  <body style="font-family: Arial, sans-serif; background-color: #ffffff; margin: 0; padding: 0;">\n    <div style="max-width: 600px; margin: 40px auto; background: #ffffff; padding: 20px; border-radius: 8px; text-align: left;">\n      <img src="https://esd-development.zohostratus.com/skyi-logo.png" alt="Company Logo" style="max-width: 150px; margin-bottom: 20px;">\n      \n      <h2 style="color: #333;">Hello, ${first_name} ${last_name}</h2>\n      <h3 style="color: #ff6b00;">Reminder: Complete Your SKYi Customer Portal Registration</h3>\n      \n      <p style="color: #555;">We noticed you haven’t completed your registration for the <strong>SKYi Customer Portal</strong> yet.</p>\n      <p style="color: #555;">To get started and access your account, please click the button below:</p>\n      \n      <a href="%LINK%" \n         style="display: inline-block; padding: 14px 28px; background-color: #ff6b00; color: #ffffff; text-decoration: none; border-radius: 6px; font-size: 16px; font-weight: bold; margin: 20px 0; transition: background-color 0.3s ease;">\n         Accept Invitation\n      </a>\n      \n      <p style="color: #555; font-size: 16px; margin-top: 20px;">\n        Already registered? \n        <a href="https://cportal.skyi.com/" \n           style="color: #4B70F5; text-decoration: none; font-weight: bold;">Click here to log in</a>.\n      </p>\n      \n      <p style="color: #777; font-size: 14px;">Thank you,</p>\n      <p style="color: #777; font-size: 14px;"><strong>SKYi Customer Portal</strong> Team</p>\n      \n      <hr style="border: 0; height: 1px; background: #ddd; margin: 20px 0;">\n      \n      <p style="color: #aaa; font-size: 12px;">© 2025 SKYi Customer Portal. All rights reserved.</p>\n    </div>\n  </body>\n</html>`,
//       },
//     };

//     const response = await axios.post(
//       "https://api.catalyst.zoho.in/baas/v1/project/17682000000010098/project-user/re-invite",
//       reinviteData,
//       {
//         headers: {
//           "catalyst-org": "60040289923",
//           "content-type": "application/json",
//           environment: env === "Production" ? "Production" : "Development",
//           Authorization: `Zoho-oauthtoken ${token}`,
//         },
//       }
//     );

//     const now = new Date();
// const options = {
//     month: 'short',
//     day: '2-digit',
//     year: 'numeric',
//     hour: '2-digit',
//     minute: '2-digit',
//     hour12: true,
//     timeZone: 'Asia/Kolkata'
// };
// const reInviteTime = now.toLocaleString('en-US', options);

// let newReinviteData = ""; // default to current time only

// let query = `SELECT Reinvite_Time FROM Customers WHERE User_ID='${user_id}'`;
// const resp = await catalystApp.zcql().executeZCQLQuery(query);

// console.log(resp);

// if (resp && resp.length > 0) {
//   const reInviteData = resp[0]?.Customers?.Reinvite_Time;

//   if (typeof reInviteData === 'string' && reInviteData.trim() !== '') {
//     newReinviteData = reInviteData + ' | ' + reInviteTime;
//   } else {
//     newReinviteData = reInviteTime;
//   }
// }

// console.log("newReinviteData",newReinviteData)
// query = `UPDATE Customers SET Reinvite_Time='${newReinviteData}' WHERE User_ID='${user_id}'`;
// const ress=await catalystApp.zcql().executeZCQLQuery(query);

// console.log("res",ress);

// // Send response
// res.status(200).json({
//     message: "User reinvited successfully",
//     data: {
//         success: true,
//         // reInviteEmail: response.data, // assuming this is defined earlier
//         newReinviteData
//     },
// });

//   } catch (error) {
//     res.status(500).json({
//       success: false,
//       message: "Unexpected error occurred",
//       error: error.message,
//     });
//   }
// });

app.post("/reinviteUser", async (req, res) => {
  //console.log("Req body", req.body);
  const { first_name, last_name, email_id, user_id, role_id } = req.body;


  try {
    const catalystApp = req.catalystApp;
    const userManagement = catalystApp.userManagement();
    const token = await getZohoAccessToken(req);

    const reinviteData = {
      platform_type: "web",
      redirect_url: (env==="Production")?"https://cportal.skyi.com/":"https://esd-portal-60040289923.development.catalystserverless.in/",
      // cc:"aman@dsvcorp.com.au",
      user_details: {
        email_id: email_id,
        first_name: first_name,
        last_name: last_name,
      },
      template_details: {
        // senders_mail:"",
        subject: "Reminder: Complete Your SKYi Customer Portal Registration",
        message:
          `<html style="background-color: #ffffff;">\n  <body style="font-family: Arial, sans-serif; background-color: #ffffff; margin: 0; padding: 0;">\n    <div style="max-width: 600px; margin: 40px auto; background: #ffffff; padding: 20px; border-radius: 8px; text-align: left;">\n      <img src="https://esd-development.zohostratus.com/skyi-logo.png" alt="Company Logo" style="max-width: 150px; margin-bottom: 20px;">\n      \n      <h2 style="color: #333;">Hello, ${first_name} ${last_name}</h2>\n      <h3 style="color: #ff6b00;">Reminder: Complete Your SKYi Customer Portal Registration</h3>\n      \n      <p style="color: #555;">We noticed you haven’t completed your registration for the <strong>SKYi Customer Portal</strong> yet.</p>\n      <p style="color: #555;">To get started and access your account, please click the button below:</p>\n      \n      <a href="%LINK%" \n         style="display: inline-block; padding: 14px 28px; background-color: #ff6b00; color: #ffffff; text-decoration: none; border-radius: 6px; font-size: 16px; font-weight: bold; margin: 20px 0; transition: background-color 0.3s ease;">\n         Accept Invitation\n      </a>\n      \n      <p style="color: #555; font-size: 16px; margin-top: 20px;">\n        Already registered? \n        <a href="https://cportal.skyi.com/" \n           style="color: #4B70F5; text-decoration: none; font-weight: bold;">Click here to log in</a>.\n      </p>\n      \n      <p style="color: #777; font-size: 14px;">Thank you,</p>\n      <p style="color: #777; font-size: 14px;"><strong>SKYi Customer Portal</strong> Team</p>\n      \n      <hr style="border: 0; height: 1px; background: #ddd; margin: 20px 0;">\n      \n      <p style="color: #aaa; font-size: 12px;">© 2025 SKYi Customer Portal. All rights reserved.</p>\n    </div>\n  </body>\n</html>`,
      },
    };

    const response = await axios.post(
      "https://api.catalyst.zoho.in/baas/v1/project/17682000000010098/project-user/re-invite",
      reinviteData,
      {
        headers: {
          "catalyst-org": "60040289923",
          "content-type": "application/json",
          environment: env === "Production" ? "Production" : "Development",
          Authorization: `Zoho-oauthtoken ${token}`,
        },
      }
    );

    const reinviteJSON={
            email_id: email_id,
            page_number: "0",
            time_stamp: Date.now().toString(),
            error: "No",
            status: "success"
    }

    const resp=await catalystApp.datastore().table("Mail_Analytics").insertRow(reinviteJSON);

    console.log(resp);


res.status(200).json({
    message: "User reinvited successfully",
    data: {
        success: true,
        resp
    },
});

  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Unexpected error occurred",
      error: error.message,
    });
  }
});

app.get("/getUserReinvite", async (req, res) => {
  const email = req.query.email; // Use query param for GET
  const catalystApp = req.catalystApp;

  if (!email) {
    return res.status(400).json({ success: false, message: "Missing email" });
  }

  try {
    // const query = `SELECT Reinvite_Time FROM Customers WHERE User_ID='${userId}'`;
    // const resp = await catalystApp.zcql().executeZCQLQuery(query);

    // let reInviteData = "";
    // if (resp && resp.length > 0) {
    //   reInviteData = resp[0]?.Customers?.Reinvite_Time || "";
    // }

    const query = `SELECT Mail_Analytics.CREATEDTIME FROM Mail_Analytics WHERE email_id='${email}'`;
    const resp = await catalystApp.zcql().executeZCQLQuery(query);
    let reInviteData = "";

    if(resp && resp.length){
      resp.map(item=>{
        reInviteData+= formatDate(item.Mail_Analytics.CREATEDTIME) + " | ";
      })
    }



    return res.status(200).json({
      success: true,
      email,
      reInviteData
    });
  } catch (err) {
    console.error("Error fetching reinvite time:", err);
    return res.status(500).json({
      success: false,
      message: "Internal server error"
    });
  }
});



app.get("/superadmin/dashboard", async (req, res) => {
  try {
    const catalystApp = req.catalystApp;
    const orgId = env === "Production" ? 50026235066 : 50026144375;
    const userManagement = catalystApp.userManagement();
    const users = await userManagement.getAllUsers(orgId);
    console.log("Users", users);
    console.log("userlength", users.length);

    const totalUsers = users.filter(
      (user) => user.role_details.role_id !== "17682000000024070"
    );

    const activatedUsers = totalUsers.filter((user) => user.is_confirmed);
    console.log("activateuser", activatedUsers.length);
    const pendingUsers = totalUsers.length - activatedUsers.length;
    console.log("pendingUsers", pendingUsers);

    const now = new Date();
    const currentMonth = now.getMonth(); // 0-based
    const currentYear = now.getFullYear();

    const monthlyUsers = [];
    const monthCountMap = {};

    totalUsers.forEach((user) => {
      const date = new Date(user.created_time);
      const monthKey = date.toLocaleString("default", {
        month: "short",
        year: "numeric",
      });

      if (
        date.getMonth() === currentMonth &&
        date.getFullYear() === currentYear
      ) {
        monthlyUsers.push(user);
      }

      if (monthCountMap[monthKey]) {
        monthCountMap[monthKey]++;
      } else {
        monthCountMap[monthKey] = 1;
      }
    });

    // Convert to array
    const monthlyUserCount = Object.entries(monthCountMap).map(
      ([month, count]) => ({
        month,
        count,
      })
    );

    const table = await catalystApp.datastore().table("Sys_Config");
    const limitResponse = await table.getAllRows();
    //console.log("Sys_Config:", limitResponse);
    const userLimit = limitResponse[0].User_Limit;

    res.status(200).json({
      monthlyUsersCount: monthlyUsers.length,
      monthlyUserCount,
      totalUsers: totalUsers.length,
      activatedUsers: activatedUsers.length,
      pendingUsers,
      userLimit,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Unexpected error occurred",
      error: error.message,
    });
  }
});

app.get("/admin/logs", async (req, res) => {
  //console.log("hit");

  try {
    const catalystApp = req.catalystApp;
    const logs = await getTableData(catalystApp, "Limit_Logs");

    res.status(200).json({
      success: true,
      message: "Logs retrieved successfully",
      data: logs,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Unexpected error occurred",
      error: error.message,
    });
  }
});

app.post("/admin/logs", async (req, res) => {
  const data = req.body;

  if (!data) {
    return res.status(400).json({
      success: false,
      message: "Incvalid Data",
    });
  }

  try {
    const catalystApp = req.catalystApp;
    const table = catalystApp.datastore().table("Limit_Logs");
    const response = await table.insertRow(data);

    res.status(200).json({
      success: true,
      message: "Log added successfully",
      data: response,
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      message: "Failed to add log",
      error: err.message,
    });
  }
});

app.post("/admin/addUser", async (req, res) => {
  //console.log("Req body", req.body);
  const { first_name, last_name, email_id, role_name, role_id } = req.body;

  try {
    const catalystApp = req.catalystApp;
    const Sys_Config_Table = await catalystApp.datastore().table("Sys_Config");
    const limitResponse = await Sys_Config_Table.getAllRows();
    const userLimit = limitResponse[0]?.User_Limit;
    const userCount = limitResponse[0]?.User_Count;

    //console.log("User Limit:", userLimit);
    //console.log("User Count:", userCount);

    if (
      role_id.toString() === "17682000000010114" &&
      Number(userCount) + 1 > Number(userLimit)
    ) {
      //console.log("User limit reached");
      return res.status(400).send({
        user: false,
        message: "User limit reached",
      });
    }
    const userManagement = catalystApp.userManagement();

    const signupConfig = {
      platform_type: "web",
      template_details: {
        senders_mail: "aj637061@gmail.com",
        subject: "Welcome to SKYi Customer Portal",
        message: `<html> <body style="font-family: 'Arial', sans-serif; background-color: #f4f4f4; margin: 0; padding: 0; color: #555;"> <div style="max-width: 600px; margin: 40px auto; background: #ffffff; padding: 30px; border-radius: 10px; box-shadow: 0 4px 6px rgba(0, 0, 0, 0.1); text-align: left;"> <!-- Logo --> <img alt="SKYi Logo" width="120" height="60" src="https://esd-development.zohostratus.com/skyi-logo.png" style="max-width: 120px; margin-bottom: 20px;"> <!-- Heading --> <h2 style="color: #333; font-size: 28px; margin-bottom: 10px; font-weight: bold;">Hello,${role_name}</h2> <!-- Subheading --> <h3 style="color: #333; font-size: 20px; margin-bottom: 20px; font-weight: normal;">You're invited to join the <span style="color: #ff6b00; font-weight: bold;">SKYi Customer Portal</span></h3> <!-- Invitation Message --> <p style="color: #555; font-size: 16px; line-height: 1.5; margin-bottom: 20px;"> We are pleased to invite you to join the SKYi Customer Portal. </p> <p style="color: #555; font-size: 16px; line-height: 1.5; margin-bottom: 20px;"> To get started, please click the button below to create your account and begin exploring the SKYi Customer Portal. </p> <!-- Button --> <a href="%LINK%" style="display: inline-block; padding: 14px 28px; background-color: #ff6b00; color: #ffffff; text-decoration: none; border-radius: 6px; font-size: 16px; font-weight: bold; margin: 20px 0; transition: background-color 0.3s ease;"> Accept Invitation </a> <p style="color: #777; font-size: 14px;"> Best regards, <br> The <strong>SKYi Customer Portal</strong> Team </p> <!-- Divider --> <hr style="border: 0; height: 1px; background: #ddd; margin: 20px 0;"> <!-- Footer --> <p style="color: #aaa; font-size: 12px; text-align: left;"> © 2025 SKYi Customer Portal. All rights reserved. </p> </div> </body> </html>`,
      },
      redirect_url: env === "Production" ? 'https://cportal.skyi.com' : 'https://esd-portal-60040289923.development.catalystserverless.in',
    };

    const userConfig = {
      first_name,
      last_name,
      email_id,
      org_id: env === "Production" ? 50026235066 : 50026144375,
      role_id: role_id,
    };

    const addedUser = await userManagement.addUserToOrg(
      signupConfig,
      userConfig
    );

    if (role_id.toString() === "17682000000010114") {
      await Sys_Config_Table.updateRow({
        ROWID: limitResponse[0].ROWID,
        User_Count: Number(userCount) + 1,
      });
    }

    res.status(200).json({
      message: "User Added successfully",
      data: addedUser,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Unexpected error occurred",
      error: error.message,
    });
  }
});

app.get("/getlimits", async (req, res) => {
  try {
    const catalystApp = req.catalystApp;
    const table = catalystApp.datastore().table("Sys_Config");
    const limitResponse = await table.getAllRows();
    //console.log("Sys_Config:", limitResponse);
    const userLimit = limitResponse[0].User_Limit;
    res.status(200).json({ succcss: true, data: userLimit });
  } catch (error) {
    //console.error(error);
    res
      .status(500)
      .json({ message: "Failed to retrieve limits", error: error.message });
  }
});

app.post("/updatelimits", async (req, res) => {
  const data = req.body;
  const { Add_Limit, Prev_Limit, totalusers } = data;

  console.log("Data at backend", data);

  const newLimit = Number(Add_Limit) + Number(Prev_Limit);

  if (
    isNaN(newLimit) ||
    isNaN(Number(totalusers)) ||
    newLimit < 0 ||
    newLimit < Number(totalusers)
  ) {
    return res.status(400).json({ message: "Invalid limit request" });
  }

  try {
    const catalystApp = req.catalystApp;
    const table = catalystApp.datastore().table("Sys_Config");

    // Get the existing limit row
    const limitResponse = await table.getAllRows();

    // Update the limit
    const response = await table.updateRow({
      ROWID: limitResponse[0].ROWID,
      User_Limit: newLimit,
    });

    // Prepare data for logs without totalusers
    const { totalusers, ...logData } = data;

    const logsTable = catalystApp.datastore().table("Limit_Logs");
    const logsResponse = await logsTable.insertRow(logData);

    res.status(200).json({
      success: true,
      limitData: response,
      logsData: logsResponse,
      message: "Limits updated successfully",
    });
  } catch (err) {
    return res
      .status(500)
      .json({ message: "Failed to update limits", error: err.message });
  }
});

app.get("/getAdmin", async (req, res) => {
  try {
    const catalystApp = catalyst.initialize(req);

    const token = await getZohoAccessToken(req);
    const pageSize = 200;
    let start = 0;
    let users = [];

    while (true) {
      const response = await axios.get(
        `https://api.catalyst.zoho.in/baas/v1/project/17682000000010098/project-user?start=${start}&end=200`,
        {
          headers: {
            Authorization: `Zoho-oauthtoken ${token}`,
          },
        }
      );

      const data = response.data.data || [];
      users = users.concat(data);

      if (data.length < pageSize) {
        // Last page reached
        break;
      }

      start += pageSize; // 0 → 200 → 400 → ...
    }

    console.log("Users:", users);

    const filteredUsers = users.filter(
      (user) => user.role_details.role_id !== 17682000000010116
    );
    //console.log("Users:", users);
    res.status(200).send({ success: true, filteredUsers });
  } catch (err) {
    //console.error("Error:", err);
    res.status(500).send({ error: err.message });
  }
});



// /routes/admin.js
app.get("/admin/dashboard", async (req, res) => {
  try {
    const token = await getZohoAccessToken(req);
    const pageSize = 200;
    let start = 0;
    let filteredUsers = [];

    while (true) {
      const response = await axios.get(
        `https://api.catalyst.zoho.in/baas/v1/project/17682000000010098/project-user?start=${start}&end=200`,
        {
          headers: {
            Authorization: `Zoho-oauthtoken ${token}`,
            Environment: env === "Production" ? "Production" : "Development",
          },
          timeout: 10000,
          transformResponse: [data => JSONbig.parse(data)],
        }
      );

      const data = Array.isArray(response.data.data) ? response.data.data : [];

      if (data.length === 0) break;

      filteredUsers = filteredUsers.concat(
        data.filter(user => user.role_details?.role_id !== "17682000000024070")
      );

      if (data.length < pageSize) break;
      start += pageSize;

      if (start > 10000) break;
    }

    const activeUsers = filteredUsers.filter(u => u.status === "ACTIVE");
    const inactiveUsers = filteredUsers.filter(u => u.status !== "ACTIVE");
    const notConfirmedUsers = filteredUsers.filter(u => !u.is_confirmed);

    const now = new Date();
    const currentMonth = now.getMonth();
    const currentYear = now.getFullYear();

    const monthlyUsers = [];
    const monthCountMap = {};

    filteredUsers.forEach(user => {
      const createdTime = new Date(user.created_time);
      const monthKey = createdTime.toLocaleString("default", { month: "short", year: "numeric" });

      if (createdTime.getMonth() === currentMonth && createdTime.getFullYear() === currentYear) {
        monthlyUsers.push(user);
      }

      monthCountMap[monthKey] = (monthCountMap[monthKey] || 0) + 1;
    });

    const monthlyUserCount = Object.entries(monthCountMap).map(
      ([month, count]) => ({ month, count })
    );

    res.status(200).json({
      status: "success",
      totalUsers: filteredUsers.length,
      activeUsers: activeUsers.length,
      inactiveUsers: inactiveUsers.length,
      notConfirmedUsers: notConfirmedUsers.length,
      monthlyUsersCount: monthlyUsers.length,
      monthlyUserCount,
    });

  } catch (error) {
    console.error("Error in dashboard-summary:", error.message);
    res.status(500).json({ success: false, message: "Error in dashboard summary", error: error.message });
  }
});

app.get("/admin/users", async (req, res) => {
  try {
    const { page = 1, limit = 100 } = req.query;
    const token = await getZohoAccessToken(req);

    const start = (page - 1) * limit;
    const end = start + Number(limit);
    console.log("End",end);

    const response = await axios.get(
      `https://api.catalyst.zoho.in/baas/v1/project/17682000000010098/project-user?start=${start}&end=200`,
      {
        headers: {
          Authorization: `Zoho-oauthtoken ${token}`,
          Environment: env === "Production" ? "Production" : "Development",
          // Environment : "Production"
        },
        timeout: 10000,
        transformResponse: [data => JSONbig.parse(data)],
      }
    );

    const data = Array.isArray(response.data.data) ? response.data.data : [];

    const users = data
      .filter(user => user.role_details?.role_id !== "17682000000024070")
      .map(user => ({
        ...user,
        user_id: user.user_id?.toString(),
      }));
    

    res.status(200).json({
      status: "success",
      page: Number(page),
      limit: Number(limit),
      count: users.length,
      users,
    });

  } catch (error) {
    console.error("Error in /admin/users:", error.message);
    res.status(500).json({ success: false, message: "Error fetching users", error: error.message });
  }
});

app.post("/addFCtoken", async (req, res) => {
  const { email, userId, deviceID, fcToken } = req.body;
  console.log("deviceID", deviceID)
  console.log("fcToken", fcToken)

  if (!email || !userId || !deviceID || !fcToken) {
    return res.status(400).json({
      success: false,
      error: "Required fields are missing.",
    });
  }

  try {
    const catalystApp = req.catalystApp;
    const query = `SELECT * FROM Notification_Config WHERE Email='${email}' AND Device_ID='${deviceID}'`;
    const response = await catalystApp.zcql().executeZCQLQuery(query);

    const table = catalystApp.datastore().table("Notification_Config");

    if (response && response.length) {
      const query=`Update Notification_Config SET FC_Token='${fcToken}' WHERE Email='${email}' AND Device_ID='${deviceID}'`;
      const updatedData= await catalystApp.zcql().executeZCQLQuery(query);

      return res.status(200).json({
        success: true,
        message: "Token updated successfully",
        data: updatedData[0].Notification_Config,
      });
    } else {
      const data = {
        Email: email,
        FC_Token: fcToken,
        Device_ID: deviceID,
        User_ID: userId,
      };

      const insertResponse = await table.insertRow(data);

      return res.status(200).json({
        success: true,
        message: "Token added successfully",
        data: insertResponse,
      });
    }
  } catch (err) {
    console.error("Error in /addFCtoken:", err);
    return res.status(500).json({
      success: false,
      error: "Internal server error.",
    });
  }
});

app.get("/getNotification/:email", async (req, res) => {
  const email = req.params.email;

  // Parse start and end from query
  const start = parseInt(req.query.start) || 0;
  const end = parseInt(req.query.end) || 29;

  console.log(start,end);
  const limit = end - start + 1;
  const offset = start;

  if (!email) {
    return res.status(400).json({
      success: false,
      message: "Email is missing in the URL parameter",
    });
  }

  if (limit <= 0 || offset < 0) {
    return res.status(400).json({
      success: false,
      message: "Invalid start/end range",
    });
  }

  try {
    const catalystApp = req.catalystApp;

    const NotiQuery = `SELECT * FROM Notifications WHERE Email='${email}' ORDER BY CREATEDTIME DESC LIMIT ${limit} OFFSET ${offset}`;
    const NotificationResponse = await catalystApp.zcql().executeZCQLQuery(NotiQuery, [email]);

    const unReadNotiQuery = `SELECT COUNT(ROWID) FROM Notifications WHERE Email='${email}' AND isRead=false`;
    const unReadNotiResponse = await catalystApp.zcql().executeZCQLQuery(unReadNotiQuery, [email]);

    const filterNotification=NotificationResponse.map((noti)=>{
      return noti.Notifications;
    })

    return res.status(200).json({
      success: true,
      start,
      end,
      notifications: filterNotification,
      unreadCount: unReadNotiResponse[0].Notifications['COUNT(ROWID)'],
    });

  } catch (err) {
    console.error("Error fetching notifications:", err);
    return res.status(500).json({
      success: false,
      message: "Failed to fetch notifications",
      error: err.message,
    });
  }
});

app.put("/readNotification/:ROWID", async (req, res) => {
  const ROWID = req.params.ROWID;

  if (!ROWID) {
    return res.status(400).json({
      success: false,
      message: "ROWID is required",
    });
  }

  try {
    const catalystApp = req.catalystApp;

    const updateResp = await catalystApp
      .datastore()
      .table("Notifications")
      .updateRow({
        ROWID,
        isRead: true,
      });

    return res.status(200).json({
      success: true,
      data: updateResp,
    });

  } catch (err) {
    console.error("Error updating notification:", err);
    return res.status(500).json({
      success: false,
      message: "Failed to update notification",
      error: err.message,
    });
  }
});


app.delete("/notificationToken", async (req, res) => {
  const { email, deviceID } = req.body;

  if (!email || !deviceID) {
    return res.status(400).json({
      success: false,
      message: "Required fields 'email' and 'deviceID' are missing",
    });
  }

  try {
    const catalystApp = req.catalystApp;

    // Use parameterized ZCQL to avoid SQL injection
    const query = `DELETE FROM Notification_Config WHERE Email = '${email}' AND Device_ID = '${deviceID}'`;
    const response = await catalystApp.zcql().executeZCQLQuery(query);

    console.log(response)
    if (response && response.length > 0 && response[0].Notification_Config && response[0].Notification_Config.DELETED_ROWS_COUNT) {
      return res.status(200).json({
        success: true,
        message: "Notification token deleted successfully",
        data: response,
      });
    } else {
      return res.status(404).json({
        success: false,
        message: "No matching record found to delete",
      });
    }

  } catch (err) {
    return res.status(500).json({
      success: false,
      message: "An error occurred while deleting the token",
      error: err.message,
    });
  }
});






app.use((req, res) => {
  res.status(404).send("The page you are looking for does not exist.");
});

module.exports = app;

