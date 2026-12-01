  const IPFS_GW = vars.get("IPFS_GW");
  const fs = require('fs-extra');
  const deffs = require('fs');
  const fsPromises = deffs.promises;
  const path = require('path');
  
  //npx hardhat --network localhost deploy-immutable-set --deploymentoptname RandomWorlds --ismutable true --contractversion 0.0.1 --traitsregversion 0.0.1
  task('deploy-immutable-set', 'Deploys an ImmutableContracts Set locally or in sepolia, grouped by Collection name / topic, outputting the ABI for the ImmutableFactory contract and the ImmutableCollection that it instantiates')
  .addParam('deploymentoptname')
  .addParam('contractversion')
  .addParam('ismutable')
  .addParam('traitsregversion')
  .setAction(async (taskArgs, args) =>{
    console.log(`deployment output name: ${taskArgs['deploymentoptname']}`)
    console.log(`version: ${taskArgs['contractversion']}`)
    console.log(`mutable: ${taskArgs['ismutable']}`)
    console.log(`network: ${args.network.name}`)
    const signers = await hre.ethers.getSigners();
    let signerAddress = signers[0].address;
    console.log(`account: ${signerAddress}`)
    const isMutable = taskArgs['ismutable'] === true || taskArgs['ismutable'] === 'true';
    const factoryName = isMutable ? "MutableFactory" : "ImmutableFactory";
    const factoryContract = await hre.ethers.getContractFactory(factoryName);
    let registryAddress = '';
    if(isMutable){
      console.log('-- reading TraitsRegistry contract --');
      const deploymentsRoot = path.join(__dirname, "..");
      const { contractAddress } = require(path.join(deploymentsRoot, 'trait_registries',`TraitsRegistry-v${taskArgs['traitsregversion']}-${args.network.name}.json`));
      if(!contractAddress || contractAddress == ''){
        console.log(`NO TRAITS REGISTRY CONTRACT FOR VERSION ${taskArgs['traitsregversion']} FOR NETWORK: ${args.network.name}`);
        return;
      }
      registryAddress = contractAddress;
    }
    const deployment = isMutable ? await factoryContract.deploy(registryAddress) : await factoryContract.deploy();
    await deployment.waitForDeployment();
    let address = await deployment.getAddress();
    console.log(`${factoryName} deployed to: ${address}`)
    const instance = await hre.ethers.getContractAt(factoryName, address);
    const owner = await instance.owner();
    console.log(`-- instance owner address: ${owner} --`)
    const catalogue = await instance.getCatalogue();
    const factoryArtifact = await hre.artifacts.readArtifact(factoryName);
    let factoryABI  = factoryArtifact.abi;
    const collectionArtifact = await hre.artifacts.readArtifact(isMutable ? 'MutableCollection' : 'ImmutableCollection');
    let collectionABI  = collectionArtifact.abi;

    const data = { 
      contractName: isMutable ? 'MutableContracts' : 'ImmutableContracts',
      version: taskArgs['contractversion'],
      network: args.network.name,
      contractAddress: address,
      ownerAddress: owner, 
      factoryABI: factoryABI,
      collectionABI: collectionABI
    }
    const deploymentsRoot = path.join(__dirname, '..');
    fs.outputJSONSync(path.resolve(deploymentsRoot,'collections', `${data.contractName}-${taskArgs['deploymentoptname']}-v${data.version}-${args.network.name}.json`), data);
  })

const sleep = (waitTimeInMs) => new Promise(resolve => setTimeout(resolve, waitTimeInMs));

async function handleIpfsDeploymentData(summary){
  console.log(`Handling images for the collection: ${summary.deployment}...`);
  let split = summary.deployment.split('-');
  if(split.length !== 2){
    console.log('handleIpfsDeploymentData >> deployment name format is wrong');
    return;
  }
  let formattedName = `${split[0]} - ${split[1]}`;
  const deploymentsRoot = path.join(__dirname, "..");
  let dataDirectory = split[1];
  const colDirPath = path.join(deploymentsRoot, 'data', dataDirectory);
  let collectionData  = require(path.join(colDirPath,`collection_data.json`));
  if(!collectionData){
      console.log(`no metadata file found for collection ${summary.deployment}. Cancelling deployment...`);
      return;
  }
  let charactersData  = require(path.join(colDirPath,`characters.json`));
  if(!charactersData){
    console.log(`no character profiles have been found for collection ${summary.deployment}. Cancelling deployment...`);
    return;
  }
  let colMetadata = collectionData.filter(x => x.name == summary.deployment)[0];
  if(!colMetadata){
      console.log("metadata file for collection not found. Cancelling upload process");
      return;
  }
  let ipfsDeployment = require(path.join(deploymentsRoot, 'ipfs', `${summary.deployment}-${summary.contractType}.json`));
  if(!ipfsDeployment){
    console.log('-- failed to load the IPFS deployment data file. Cancelling deployment --');
    return;
  }
  if(!ipfsDeployment.modelsData.folderCid){
    console.log('-- No models CID found in IPFS data file. Cancelling deployment --');
    return;
  }
  if(!ipfsDeployment.modelsMetadata.folderCid){
    console.log('-- No metadata CID found in IPFS data file. Cancelling deployment --');
    return;
  }
  summary = {
      ...summary,
      collectionName: formattedName,
      collectionDescription: colMetadata.description,
      isFreeCollection: colMetadata.price <= 0,
      defaultWeiPrice: colMetadata.price*(10**18),
      isLimitedCollection: colMetadata.maxMints > 0,
      maxMints: colMetadata.maxMints,
      ipfsDeployment: ipfsDeployment,
      logoImgEndpoint: `https://ipfs.io/ipfs/${ipfsDeployment.modelsData.folderCid}/${colMetadata.imgName}`
  }
  console.log(`Collection metadata loaded. DefaultWeiPrice: ${summary.defaultWeiPrice} `);
  console.log('RW model IPFS images status', summary.ipfsDeployment);
  let metadataFolder = summary.ipfsDeployment.modelsMetadata.metadata;
  console.log('beginning metadata upload process. metadata files: ', metadataFolder)
  let metaData = [];
  let mints = 0;
  collectionData.forEach(file => {
    if(!summary.ipfsDeployment.modelsData.failedUploads.includes(x => x.imgName) && !file.imgName.includes('_logo')){
      if(file.name !== summary.deployment && summary.isLimitedCollection)
        mints += file.maxMints;
      //Default price for ALL models (collection price)
      let price = file.price; 
      // if there is no default collection price and the model has a specific price, we set it as the default price for that model
      if(price <= 0.0 && colMetadata.price > 0.0)
        price = colMetadata.price;
      console.log(`-- reading char profile for: ${file.name} --`)
      let fileNameSplit = file.imgName.split('.');
      let metadata = metadataFolder.find(x => x.name === file.name);
      if(metadata){
        metaData.push({
          ...metadata,
          maxMints: file.maxMints,
          weiPrice: price*(10**18),
          rarity: file.rarity,
          fileName: fileNameSplit[0],
          extension: `.${fileNameSplit[1]}`
        });
      }else{
        console.log('no metadata found for this model. adding it to failed uploads', file.imgName);
        failedUploads.push(file.imgName);
      }     
    }    
  })
  if(summary.maxMints < mints){
      console.log(`Max Collection mints ${summary.maxMints} is less than the individual model max mints sum, new maximum is: ${mints}`);
      summary.maxMints = mints;
  }
  summary = {
      ...summary,
      nftMetadata: {
          imagesCid: summary.ipfsDeployment.modelsData.folderCid,
          metaCid: summary.ipfsDeployment.modelsMetadata.folderCid,
          metadata: metaData
      }
  }
  console.log('validating collection models metadata...', summary.nftMetadata);
  return summary;
  
}

//npx hardhat --network localhost factory-deploy-rw-collection --contracttype ImmutableCollection --deploymentversion 0.0.1 --factorydeployment ImmutableContracts-RandomWorlds-v0.0.1 --deploymentname RandomWorlds-Season1 --tokenname RandomWorldsTest --tokensymbol RNDS1
task('factory-deploy-rw-collection', 'Deploys an ImmutableCollection contract for a RandomWorlds collection')
.addParam('contracttype') //ImmutableCollection | MutableCollection
.addParam('deploymentversion')
.addParam('factorydeployment') // ImmutableFactory-RandomWorlds-v0.0.1-sepolia
.addParam('deploymentname') //split '-' --> RandomWorlds-Season1 <- col metadata en json
.addParam('tokenname')
.addParam('tokensymbol')
.setAction(async (taskArgs, args) =>{
//getFactoryDeployment
if(!IPFS_GW ){
  console.log('-- IPFS GW variable unset, invalid deployment data --');
}
  let chain = args.network.name;
  let split = taskArgs['deploymentname'].split('-');
  if(split.length !== 2){
    console.log(`-- invalid deployment name: ${taskArgs['deploymentname']} --`);
    return;
  }
  summary = {
    contractType : taskArgs["contracttype"],
    version: taskArgs["deploymentversion"],
    deployment: taskArgs['deploymentname'],
    tokenName: taskArgs['tokenname'],
    tokenSymbol: taskArgs['tokensymbol'],
    network: chain
  };
  const deploymentsRoot = path.join(__dirname, '..');
  let factoryDeployment = require(path.resolve(deploymentsRoot, `collections/${taskArgs['factorydeployment']}-${chain}.json`));
  const { factoryABI, collectionABI, ownerAddress } = factoryDeployment;
  //getDeploymentInstance
  const signers = await hre.ethers.getSigners();
  // https://stackoverflow.com/questions/76137839/error-contract-runner-does-not-support-calling-operation-call-code-unsuppor
  // The problem is you are trying to use a contract instance created with a "provider". 
  // A provider only supports querying, not calling. You need to create a contract instance with a signer
  console.log('FACTORY ABI', factoryABI);
  console.log('signer[0]', signers[0]);
  console.log('deployment.ownerAddress', ownerAddress);
  let factory = new hre.ethers.Contract(factoryDeployment.contractAddress, factoryABI, signers[0]);
  //const factory = await hre.ethers.getContractAt('ImmutableFactory', contractAddress);
  console.log('factory instance OK', factoryDeployment.contractAddress);
  let owner = await factory.owner();
  console.log('owner', owner);
  summary = await handleIpfsDeploymentData(summary);
  console.log(summary);
  //deployCollection
  if(summary.ipfsDeployment.modelsData.failedUploads.length > 0){
    console.log('An error has occured while uploading the NFTs data');
    return;
  }

  console.log('deploy params: ',summary.tokenName, summary.tokenSymbol, summary.logoImgEndpoint,summary.collectionName, summary.collectionDescription, summary.maxMints, summary.defaultWeiPrice);
  let tx = await factory.deployCollection(summary.tokenName, summary.tokenSymbol, summary.logoImgEndpoint, summary.collectionName, summary.collectionDescription, summary.maxMints, summary.defaultWeiPrice);
  await tx.wait();
  console.log('-- tx done --')
  console.log('-- awaiting for tx --')
  summary = {
    ...summary,
    factoryAddress: factoryDeployment.contractAddress,
    contractOwner: signers[0]
  }
  fs.outputJSONSync(path.join(deploymentsRoot, 'collections', `${summary.contractType}-v${summary.version}-${summary.deployment}-${summary.network}-summary.json`), summary);

  let deployedCollections = await factory.getCatalogue();
  console.log('deployedCatalogue', deployedCollections);
  
  let deployedAddress = deployedCollections.slice(-1)[0];
  if(!deployedAddress){
    console.log('-- ERROR :: No summary found for the deployed collection among the retrieved factory summaries');
    return;
  }
  console.log('current collection', deployedAddress);
  let collection = new hre.ethers.Contract(deployedAddress, collectionABI, signers[0]);
  let collectionData = await getImmutableCollectionSummary(collection);
  console.log('-- DEPLOYED COL DATA --', collectionData);
  if(!collectionData){
    console.log('-- failed to retrieve the contract summary data --');
    return;
  }

  console.log(`Deployed collection NAME / SYMBOL : ${collectionData.tokenName} / ${collectionData.symbol}`);
  if(collectionData.tokenName && collectionData.symbol){
    summary = {
      ...summary,
      factoryAddress: factoryDeployment.contractAddress,
      contractAddress: deployedAddress,
      contractOwner: signers[0].address,
      tokenName: collectionData.tokenName,
      tokenSymbol: collectionData.symbol,
      abi: collectionABI
    }

    modelsMeta = summary.nftMetadata.metadata;
    deploymentStatus = {
      settedModels: [],
      ipfsDataSet: false,
      enabledTokens: ['ETH']
    }
    try{
      if(modelsMeta.length > 0){ 
        console.log('-- setting IPFS data --');
        let tx = await collection.setIpfsData(summary.nftMetadata.imagesCid, summary.nftMetadata.metaCid, IPFS_GW);
        await tx.wait();
        deploymentStatus.ipfsDataSet = true;
        let chainData = []
        for(let i = 0; i < modelsMeta.length; i++){
          let item = modelsMeta[i];
          console.log('set model params', item.name, item.fileName, item.extension, item.description, item.maxMints, item.weiPrice, item.rarity);
          tx = await collection.setModel(item.name, item.fileName, item.extension, item.description, item.maxMints, item.weiPrice, item.rarity);
          console.log('awaiting for TX to complete...');
          await tx.wait();
          let modelData = await collection.modelInfo(item.fileName);
          if(modelData && modelData.name === item.name){
            chainData.push(modelData);
            deploymentStatus.settedModels.push(item.fileName);
          }
        }
        if(modelsMeta.length !== chainData.length){
          console.log('ERROR :: An error has occured while sending the models data to the contract.')
          return;
        }
        console.log('-- DEPLOYED METADATA --', chainData);
        //setIpfsData
        
        let contractSummary = await getImmutableCollectionSummary(collection);
        summary = {
          ...summary,
          contractSummary,
          deploymentStatus
        }
        console.log('-- retrieving updated contract data --', contractSummary);
      }
      else console.log('ERROR :: No NFT metadata found in summary')
    }
    catch(e){
      console.log('-- an error has occured while setting the smartcontract data --', e);
      summary = {
        ...summary,
        deploymentStatus
      }
    }
  }
  else console.log('An error has occured with the deployed contract. No deployed collection data found.');

  console.log('-- deployed collection summary with metadata --', summary);
  fs.outputJSONSync(path.join(deploymentsRoot, 'collections', `${summary.contractType}-v${summary.version}-${summary.deployment}-${summary.network}-summary.json`), summary);

})

//npx hardhat --network sepolia set-deployment-models --deploymentname RandomWorlds-Season_1 --deploymentversion 0.1.1
task('set-deployment-models', 'Sets the collection models data for a given deployment if they are not already set')
.addParam('deploymentname') //split '-' --> RandomWorlds-Season1 <- col metadata en json
.addParam('deploymentversion')
.setAction(async (taskArgs, args) =>{
  console.log(`Setting models for deployment: ${taskArgs['deploymentname']}...`);
  let chain = args.network.name;
  const deploymentsRoot = path.join(__dirname, '..');
  let deploymentSummary = require(path.resolve(deploymentsRoot, `collections/ImmutableCollection-v${taskArgs['deploymentversion']}-${taskArgs['deploymentname']}-${chain}-summary.json`));
  const { abi, contractOwner, contractAddress, nftMetadata} = deploymentSummary;
  //getDeploymentInstance
  const signers = await hre.ethers.getSigners();
  const signer = signers.filter(x => x.address === contractOwner)[0]
  if(!signer){
    console.log('-- no signer found for deployment --')
    return;
  }
  // https://stackoverflow.com/questions/76137839/error-contract-runner-does-not-support-calling-operation-call-code-unsuppor
  // The problem is you are trying to use a contract instance created with a "provider". 
  // A provider only supports querying, not calling. You need to create a contract instance with a signer
  console.log('signer', signer);
  console.log('ownerAddress', contractOwner);
  console.log('contractAddress', contractAddress);
  let collection = new hre.ethers.Contract(contractAddress, abi, signer);
  for(let i = 0; i < nftMetadata.metadata.length; i++) {
    let item = nftMetadata.metadata[i];
    if(item.name.trim() === taskArgs['deploymentname'].trim()) continue;
    console.log('--querying item--', item);
    try{
      let modelInfo = await collection.modelInfo(item.fileName);
      console.log('-- model already set -- ',modelInfo);
      continue; 
    }catch(error){
      console.log('-- setting model --', item.name);
      const tx = await collection.setModel(item.name, item.fileName, item.extension, item.description, item.maxMints, item.weiPrice, item.rarity);
      await tx.wait();
    }
  };
})
//npx hardhat --network sepolia set-deployment-ipfs-data --deploymentname RandomWorlds-Season1 --deploymentversion 0.0.1
task('set-deployment-ipfs-data', 'Set the collection IPFS relevant data.')
.addParam('deploymentname') //split '-' --> RandomWorlds-Season1 <- col metadata en json
.addParam('deploymentversion')
.setAction(async (taskArgs, args) =>{
  console.log(`Setting models for deployment: ${taskArgs['deploymentname']}...`);
  let chain = args.network.name;
  let deploymentSummary = require(path.resolve(__dirname, `deployments/collections/ImmutableCollection-v${taskArgs['deploymentversion']}-${taskArgs['deploymentname']}-${chain}-summary.json`));
  const { abi, contractOwner, contractAddress, nftMetadata } = deploymentSummary;
  //getDeploymentInstance
  const signers = await hre.ethers.getSigners();
  const signer = signers.filter(x => x.address === contractOwner)[0]
  if(!signer){
    console.log('-- no signer found for deployment --')
    return;
  }
  let collection = new hre.ethers.Contract(contractAddress, abi, signer);
  await collection.setIpfsData(nftMetadata.imagesCid, nftMetadata.metaCid, IPFS_GW);
  console.log('--waiting 10 seconds for tx--')
  await sleep(1000);
  let contractData = await collection.getContractSummary();
  console.log('cids', contractData.modelsCid, contractData.metaCid);
  if(contractData.modelsCid && contractData.metaCid){
    console.log(`-- model / meta CIDs: ${contractData.modelsCid} / ${contractData.metaCid}`);
  }
});
//npx hardhat --network localhost enable-deployment-words-token --deploymentname RandomWorlds-Season_1 --deploymentversion 0.0.1 --tokenaddress 0x7cb5238CfeFCe6a95A6542410Ac0BBcfc6BEB22B --scaledexchangerate 10 --ismutable true
task('enable-deployment-words-token', 'Enables the specified WORDS token for the given deployment')
.addParam('deploymentname') //split '-' --> RandomWorlds-Season1 <- col metadata en json
.addParam('deploymentversion')
.addParam('tokenaddress')
.addParam('scaledexchangerate')
.addParam('ismutable')
.setAction(async (taskArgs, args) =>{
  console.log(`Enabling ${taskArgs['tokenname']} token for deployment: ${taskArgs['deploymentname']}...`);
  let chain = args.network.name;
  let isMutable = taskArgs['ismutable'] === true || taskArgs['ismutable'] === 'true';
  let contract = isMutable ? 'MutableCollection' : 'ImmutableCollection';
  const deploymentsRoot = path.join(__dirname, "..");
  let deploymentSummary = require(path.resolve(deploymentsRoot, `collections/${contract}-v${taskArgs['deploymentversion']}-${taskArgs['deploymentname']}-${chain}-summary.json`));
  const { abi, contractOwner, contractAddress} = deploymentSummary;
  const signers = await hre.ethers.getSigners();
  const signer = signers.filter(x => x.address === contractOwner)[0]
  if(!signer){
    console.log('-- no signer found for deployment --')
    return;
  }
  let collection = new hre.ethers.Contract(contractAddress, abi, signer);
  let exchangeRate = hre.ethers.parseUnits("1", 'ether');
  exchangeRate = Number(exchangeRate) * taskArgs['scaledexchangerate'];
  let enabledAddress = await collection.wordsToken();
  if(enabledAddress === taskArgs['tokenaddress']){
    console.log('-- TOKEN ALREADY ENABLED --');
    let currentExchangeRate = await collection.wordsExchangeRate();
    if(currentExchangeRate  == BigInt(exchangeRate)){
      console.log('-- TOKEN ALREADY ENABLED WITH SAME EXCHANGE RATE --');
      return;
    }
  }
  console.log(`-- WORDS EXCHANGE RATE: ${exchangeRate} --`);
  const tx = await collection.setWordsConfig(taskArgs['tokenaddress'], BigInt(exchangeRate));
  console.log("-- enabling token --")
  await tx.wait();
  enabledAddress = await collection.wordsToken();
  console.log('enabled token address', enabledAddress);
  if(enabledAddress !== taskArgs['tokenaddress']){
    console.log('-- An error has occured while enabling the token');
    return;
  }
  if(!deploymentSummary.deploymentStatus.enabledTokens.includes("WORDS"))
    deploymentSummary.deploymentStatus.enabledTokens.push("WORDS");
  deploymentSummary.deploymentStatus.wordsAddress = taskArgs['tokenaddress'];
  deploymentSummary.deploymentStatus.wordsExchangeRate = `1 : ${taskArgs['scaledexchangerate']} ether - (${exchangeRate} wei)`;
  fs.outputJSONSync(path.join(deploymentsRoot, 'collections', `${contract}-v${taskArgs['deploymentversion']}-${taskArgs['deploymentname']}-${chain}-summary.json`), deploymentSummary);
})

//npx hardhat --network localhost mint-rw-character --deploymentname RandomWorlds-Season_1 --deploymentversion 0.0.1 --modelname Abigail_Williams --paymenttoken ETH --recieveraddress 0xee6870759cbDdFb12EE3A4547C35FFB667717df4
//npx hardhat --network sepolia mint-rw-character --deploymentname RandomWorlds-Season_1 --deploymentversion 0.0.1 --modelname Abigail_Williams --paymenttoken ETH --recieveraddress 0xee6870759cbDdFb12EE3A4547C35FFB667717df4 --ismutable true
task('mint-rw-character', 'Mints a Character NFT for a RandomWorlds deployment using the specified token')
.addParam('deploymentname') //split '-' --> RandomWorlds-Season1 <- col metadata en json
.addParam('deploymentversion')
.addParam('modelname')
.addParam('paymenttoken')
.addParam('recieveraddress')
.addParam('ismutable')
.setAction(async (taskArgs, args) =>{
  let chain = args.network.name;
  const isMutable = taskArgs['ismutable'] === true || taskArgs['ismutable'] === 'true';
  params = {
    deployment: taskArgs['deploymentname'],
    version: taskArgs['deploymentversion'],
    network: chain,
    model: taskArgs['modelname'],
    token: taskArgs['paymenttoken'],
    collector: taskArgs['recieveraddress'] 
  }
  const contractName = isMutable ? 'MutableCollection' : 'ImmutableCollection';
  console.log(`-- minting ${params.model} from ${params.deployment}-${params.version} (${params.network}) using ${params.token} for address: ${params.collector} --`);
  const deploymentsRoot = path.join(__dirname, '..');
  let deploymentSummary = require(path.resolve(deploymentsRoot, `collections/${contractName}-v${taskArgs['deploymentversion']}-${taskArgs['deploymentname']}-${chain}-summary.json`));
  console.log('-- deployment summary --', deploymentSummary);
  const { abi, contractOwner, contractAddress, nftMetadata} = deploymentSummary;
  //getDeploymentInstance
  const signers = await hre.ethers.getSigners();
  const signer = signers.filter(x => x.address === contractOwner)[0];
  if(!signer){
    console.log('-- no signer found for deployment --');
    return;
  }
  let modelData = nftMetadata.metadata.filter(x => x.fileName === params.model)[0];
  if(!modelData){
    console.log(`-- No model found in deployment metadata for model_name: ${params.model}. Cancelling process --`);
    return;
  }
  let collection = new hre.ethers.Contract(contractAddress, abi, signer);
  let totalMints = await collection.tokenId();
  let nextMintId = parseInt(totalMints) + 1;
  let ownerOf = '';
  switch(params.token){
    case("ETH"):
      console.log(`-- attempting to mint a RandomWorlds model (${params.model}) for ${modelData.weiPrice} ${params.token} --`);
      console.log(`-- current mints: ${totalMints} / next: ${nextMintId} --`);
      const tx = await collection.etherMint(params.collector,params.model, {value: `${modelData.weiPrice}`});
      await tx.wait();
      ownerOf = await collection.ownerOf(parseInt(nextMintId));
      console.log(`-- owner of Character #${nextMintId}: ${ownerOf}`);
      if(ownerOf !== params.collector)
        console.log(`-- ERROR :: owner of Character #${nextMintId} is not ${params.collector} --`);
    break;
    default:
      // TODO: enable WORDS contract
    break;
  }
})

// npx hardhat --network localhost add-locker --deploymentname RandomWorlds-Season_1 --deploymentversion 0.0.1 --lockeraddress 0xA59e88C0E877Cd0bf6b4aEc3b7B85690935107a7 --enable true --ismutable true
task('add-locker', 'Adds a contract address as character locker so they can be locked from a GameSession contract call')
.addParam('deploymentname') //split '-' --> RandomWorlds-Season1 <- col metadata en json
.addParam('deploymentversion')
.addParam('lockeraddress')
.addParam('enable')
.addParam('ismutable')
.setAction(async (taskArgs, args) => {
  const chain = args.network.name;
  const isEnable = taskArgs['enable'] === true || taskArgs['enable'] === 'true';
  const isMutable = taskArgs['ismutable'] === true || taskArgs['ismutable'] === 'true';
  const contractName = isMutable ? 'MutableCollection' : 'ImmutableCollection';
  console.log(`-- enabling locker contract for ${contractName}-v${taskArgs['deploymentversion']}-${args.network.name} >> Locker address: ${taskArgs['lockeraddress']} --`);
  const deploymentsRoot = path.join(__dirname, '..');
  let deploymentSummary = require(path.resolve(deploymentsRoot, `collections/${contractName}-v${taskArgs['deploymentversion']}-${taskArgs['deploymentname']}-${chain}-summary.json`));
  const { abi, contractOwner, contractAddress} = deploymentSummary;
  const signers = await hre.ethers.getSigners();
  const signer = signers.filter(x => x.address === contractOwner)[0];
  if(!signer){
    console.log('-- no signer found for deployment --');
    return;
  }
  const contract = new hre.ethers.Contract(contractAddress, abi, signer);
  const isLocker = await contract.lockers(taskArgs['lockeraddress']);
  console.log(`-- is locker: ${isLocker} --`);
  if(isLocker){
    if(isEnable){
      console.log('-- address is already locker --');
      return;
    }
  }
  else{
    if(!isEnable){
      console.log('-- address is not locker --');
      return;
    }
  }
  const tx = await contract.setLocker(taskArgs['lockeraddress'], isEnable);
  await tx.wait();
  if(deploymentSummary.deploymentStatus.lockers){
    if(!deploymentSummary.deploymentStatus.lockers.includes(taskArgs['lockeraddress'])){
      if(isEnable)
        deploymentSummary.deploymentStatus.lockers.push(taskArgs['lockeraddress']);
    }
    else{
      if(!isEnable)
        deploymentSummary.deploymentStatus.lockers = deploymentSummary.deploymentStatus.lockers.filter(x => x !== taskArgs['lockeraddress']);
    }
  }
  else {
    if(isEnable)
      deploymentSummary.deploymentStatus.lockers = [taskArgs['lockeraddress']];
  }
  deploymentSummary = {
    ...deploymentSummary
  }
  fs.outputJSONSync(path.join(deploymentsRoot, 'collections', `${contractName}-v${taskArgs['deploymentversion']}-${taskArgs['deploymentname']}-${chain}-summary.json`), deploymentSummary);
})
async function getImmutableCollectionSummary(collection){
  let tokenName = await collection.name();
  let symbol = await collection.symbol();
  let imagesCid = await collection.modelsFolderCID();
  let metadataCid = await collection.metadataFolderCID()
  let description = await collection.collectionDescription();
  let name = await collection.collectionName();
  let endpoint = await collection.endpoint();
  let logoEndpoint = await collection.logoEndpoint();
  let isLimited = await collection.isLimited();
  let maxMints = await collection.maxMints();
  let isOutOfStock = await collection.isOutOfStock();
  let defaultWeiPrice = await collection.defaultWeiPrice();
  let models = await collection.models();
  return {
    tokenName: tokenName,
    symbol: symbol,
    name: name,
    description: description,
    imagesCid: imagesCid,
    metadataCid: metadataCid,
    endpoint: endpoint,
    logoEndpoint: logoEndpoint,
    isLimited: isLimited,
    maxMints: Number(maxMints),
    isOutOfStock: isOutOfStock,
    defaultWeiPrice: Number(defaultWeiPrice),
    models: models
  }
};