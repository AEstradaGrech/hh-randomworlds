const path = require('path');
const fs = require('fs-extra');
const sleep = (waitTimeInMs) => new Promise(resolve => setTimeout(resolve, waitTimeInMs));
// npx hardhat --network localhost deploy-traits-registry --deploymentoptname TraitsRegistry --contractversion 0.0.1
task('deploy-traits-registry', 'Deploys a TraitsRegistry contract in hardhat or sepolia')
  .addParam('deploymentoptname')
  .addParam('contractversion')
  .setAction(async (taskArgs, args) =>{
    const signers = await hre.ethers.getSigners();
    let signerAddress = signers[0].address;
    console.log(`account: ${signerAddress}`)

    const registryContract = await hre.ethers.getContractFactory('TraitsRegistry');
    
    const deployment = await registryContract.deploy(signerAddress);
    await deployment.waitForDeployment();
    const address = await deployment.getAddress();
    const contractArtifact = await hre.artifacts.readArtifact('TraitsRegistry');
    let contractABI  = contractArtifact.abi;
     const data = { 
      contractName: taskArgs['deploymentoptname'],
      version: taskArgs['contractversion'],
      network: args.network.name,
      contractAddress: address,
      ownerAddress: signerAddress, 
      contractABI: contractABI,
      deployedTraits: []
    }
    const deploymentsRoot = path.join(__dirname, '..');
    fs.outputJSONSync(path.resolve(deploymentsRoot,'trait_registries', `${data.contractName}-v${data.version}-${args.network.name}.json`), data);
    return data;
  })

function traitToTuple(trait){
    const tuple = [];
    Object.keys(trait).filter(x => x !== "name").forEach(key => {tuple.push(trait[key])});
    return tuple;
}

// npx hardhat --network localhost set-default-traits --deploymentname TraitsRegistry --contractversion 0.0.1 --override false
task('set-default-traits', 'Adds the default MutableCollection traits to the registry')
  .addParam('deploymentname')
  .addParam('contractversion')
  .addParam('override')
  .setAction(async (taskArgs, args) =>{
    const signers = await hre.ethers.getSigners();
    let signerAddress = signers[0].address;
    console.log(`account: ${signerAddress}`);
    const isOverride = taskArgs['override'] === true || taskArgs['override'] === "true";
    const deploymentsRoot = path.join(__dirname, '..');
    const deploymentFilename = `${taskArgs['deploymentname']}-v${taskArgs['contractversion']}-${args.network.name}.json`;
    const deploymentData = require(path.join(deploymentsRoot, 'trait_registries', deploymentFilename));
    if(!deploymentData.contractABI || !deploymentData.contractAddress){
        console.log(`No data found for deployment file: ${deploymentFilename}`);
        return;
    }
    const traitsCatalogue = require(path.join(deploymentsRoot, 'data', 'traits', 'traits.json'));
    if(!traitsCatalogue){
        console.log('-- No traits catalogue found --');
        return;
    }
    console.log(`-- Setting traits for address: ${deploymentData.contractAddress} --`); 
    let registry = new hre.ethers.Contract(deploymentData.contractAddress, deploymentData.contractABI, signers[0]);
    
    let currentTraits = isOverride ? [] : [...deploymentData.deployedTraits];
    for(let i = 0; i <traitsCatalogue.length; i++){
        const trait = traitsCatalogue[i];
        if(!currentTraits.filter(x => x.displayName === trait.displayName)[0]){
            console.log(`-- setting trait: ${trait.displayName} --`);
            let key = hre.ethers.encodeBytes32String(trait.name);
            let params = traitToTuple(trait);
            console.log(`-- KEY: ${key} >> PARAMS: ${params} --`);
            const tx = await registry.defineTrait(key, params);
            await tx.wait()
            currentTraits.push(trait);
        }
        
    }
    deploymentData.deployedTraits = currentTraits
    const data = { 
      ...deploymentData
    }

    fs.outputJSONSync(path.resolve(deploymentsRoot,'trait_registries', `${deploymentFilename}`), data);
    return data;
  })

  