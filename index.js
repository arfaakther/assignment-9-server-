import express from 'express';
import cors from 'cors';
import { MongoClient } from 'mongodb';
import 'dotenv/config';

const app = express();
const port = process.env.PORT || 5000;

// middleware
app.use(express.json());
app.use(cors());

const client = new MongoClient(process.env.MONGODB_URI);
export async function connectToMongoDB() {
    try {
        await client.connect();
        console.log("You successfully connected to MongoDB!");
        return client;
    } catch (err) {
        console.dir(err);
    }
}
const connectedClient = await connectToMongoDB();
const database = connectedClient.db("gearloop");
const users = database.collection("user");
const equipments = database.collection("equipments");

app.get('/', (req, res) => {
  res.send('Hello GEARLOOP!');
});

app.get('/users', async (req, res) => {
    const cursor = users.find({});
    const result = await cursor.toArray();
    res.send(result);
})

// equipments
app.post('/equipments', async (req, res) => {
    const equipment = req.body;
    const result = await equipments.insertOne(equipment);
    res.send(result);
})

app.get("/equipments", async (req, res) => {
  const result = await equipments.find().toArray();
  res.send(result);
});

// Get approved equipment with search, filters and sorting
app.get("/equipments", async (req, res) => {
  try {
    const {
      search,
      category,
      rentalType,
      minPrice,
      maxPrice,
      availability,
      sort,
    } = req.query;

    const query = {
      status: "approved",
    };

    // Search by equipment name or location
    if (search) {
      query.$or = [
        { name: { $regex: search, $options: "i" } },
        { location: { $regex: search, $options: "i" } },
      ];
    }

    // Category filter
    if (category && category !== "All") {
      query.category = category;
    }

    // Rental type filter
    if (rentalType && rentalType !== "All") {
      query.rentalType = rentalType;
    }

    // Price range filter
    if (minPrice || maxPrice) {
      query.rentalPrice = {};

      if (minPrice) {
        query.rentalPrice.$gte = Number(minPrice);
      }

      if (maxPrice) {
        query.rentalPrice.$lte = Number(maxPrice);
      }
    }

    // Availability filter
    if (availability === "available") {
      query.availableQuantity = { $gt: 0 };
    } else if (availability === "unavailable") {
      query.availableQuantity = { $lte: 0 };
    }

    // Sorting
    let sortOption = { createdAt: -1 };

    if (sort === "price-low") {
      sortOption = { rentalPrice: 1 };
    } else if (sort === "price-high") {
      sortOption = { rentalPrice: -1 };
    } else if (sort === "recent") {
      sortOption = { createdAt: -1 };
    }

    const result = await equipments
      .find(query)
      .sort(sortOption)
      .toArray();

    res.send(result);
  } catch (error) {
    res.status(500).send({
      message: "Failed to fetch equipment.",
    });
  }
});


app.listen(port, () => {
  console.log(`Example app listening on port ${port}`);
});